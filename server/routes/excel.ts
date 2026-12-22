// "Export to Excel for any filtered view" and the data migration of Compliance_Dash_board.xlsx (spec 7.4).
import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { all, get, getSetting, insert, run, setSetting, tx } from '../db.ts';
import { bad, can, requireAuth, requirePerm } from '../http.ts';
import { COMPLIANCE_ITEMS, ENTITY_TYPES, STATUS_SYNONYMS, itemApplies } from '../constants.ts';
import { audit, encrypt } from '../services/security.ts';
import { createLead } from '../services/leads.ts';
import { recomputeOverall, upsertCompliance } from '../services/automation.ts';
import { fyBounds, today } from '../services/periods.ts';

export const excel = Router();
excel.use(requireAuth);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// ---------- export ----------
interface Col { key: string; label: string; width?: number; type?: 'date' | 'number' | 'text' }
excel.post('/export', requirePerm('export'), async (req, res) => {
  const b = req.body || {};
  const sheets: { name: string; columns: Col[]; rows: Record<string, unknown>[] }[] = b.sheets || [];
  if (!sheets.length) throw bad('Nothing to export');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Earendil CRM'; wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(String(s.name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    ws.columns = s.columns.map((c) => ({ header: c.label, key: c.key, width: c.width || Math.min(40, Math.max(10, c.label.length + 4)) }));
    for (const r of s.rows.slice(0, 50000)) {
      const out: Record<string, unknown> = {};
      for (const c of s.columns) {
        const v = r[c.key];
        out[c.key] = c.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? new Date(v.slice(0, 10)) : c.type === 'number' && v != null && v !== '' ? Number(v) : v ?? '';
      }
      ws.addRow(out);
    }
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } };
    s.columns.forEach((c, i) => { if (c.type === 'date') ws.getColumn(i + 1).numFmt = 'dd-mmm-yyyy'; if (c.type === 'number') ws.getColumn(i + 1).numFmt = '#,##0.00'; });
  }
  audit(req.user!.id, 'export', null, null, { filename: b.filename, sheets: sheets.map((s) => ({ name: s.name, rows: s.rows.length })) });
  const buf = await wb.xlsx.writeBuffer();
  const fname = String(b.filename || 'export').replace(/[^A-Za-z0-9 _.-]/g, '') + '.xlsx';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
  res.send(Buffer.from(buf as ArrayBuffer));
});

// ---------- migration import ----------
type Target = { kind: 'client'; field: string } | { kind: 'item'; key: string } | { kind: 'extra'; key: string } | { kind: 'meta'; field: string }
  | { kind: 'cred'; field: 'it_user' | 'it_pass' | 'gst_user' | 'gst_pass' } | { kind: 'skip'; reason: string } | { kind: 'remarks' };

const HEADER_RULES: [RegExp, Target][] = [
  [/^(s\.?\s*no|sl\.?\s*no|sr\.?\s*no|#)$/, { kind: 'skip', reason: 'serial number' }],
  [/(income ?tax|\bit\b).*(user|id|login)/, { kind: 'cred', field: 'it_user' }],
  [/(income ?tax|\bit\b).*(pass|pwd)/, { kind: 'cred', field: 'it_pass' }],
  [/gst.*(user|id|login)(?!.*in)/, { kind: 'cred', field: 'gst_user' }],
  [/gst.*(pass|pwd)/, { kind: 'cred', field: 'gst_pass' }],
  [/pass|pwd/, { kind: 'skip', reason: 'password column without a known portal — not imported' }],
  [/^(client|name|client name|name of (the )?client|company( name)?)$/, { kind: 'client', field: 'name' }],
  [/entity|constitution|^type$/, { kind: 'client', field: 'entity_type' }],
  [/^pan$|pan no/, { kind: 'client', field: 'pan' }],
  [/gstin|gst no/, { kind: 'client', field: 'gstin' }],
  [/^cin|llpin/, { kind: 'client', field: 'cin' }],
  [/incorporat|date of reg|^doi$/, { kind: 'client', field: 'incorporation_date' }],
  [/referr|reference|group/, { kind: 'client', field: 'referred_by' }],
  [/mobile|phone|contact no/, { kind: 'client', field: 'poc_mobile' }],
  [/e-?mail/, { kind: 'client', field: 'poc_email' }],
  [/intern/, { kind: 'meta', field: 'assigned_intern' }],
  [/itr ?prepar/, { kind: 'meta', field: 'itr_preparer' }],
  [/assigned/, { kind: 'meta', field: 'assigned_to' }],
  [/client status|stage/, { kind: 'client', field: 'stage' }],
  [/payment remark/, { kind: 'meta', field: 'payment_remarks' }],
  [/annual (compliance|fee)/, { kind: 'item', key: 'annual_fee' }],
  [/kyc/, { kind: 'client', field: 'kyc_status' }],
  [/roc.*(20\d\d|prev|last)/, { kind: 'item', key: 'prev_roc' }],
  [/itr.*(20\d\d|prev|last)/, { kind: 'item', key: 'prev_itr' }],
  [/srn/, { kind: 'extra', key: 'adt1' }],
  [/adt.*agm/, { kind: 'item', key: 'adt1_agm' }],
  [/adt/, { kind: 'item', key: 'adt1' }],
  [/inc.?20/, { kind: 'item', key: 'inc20a' }],
  [/dpt/, { kind: 'item', key: 'dpt3' }],
  [/doc.*fs|documents? for|docs/, { kind: 'item', key: 'fs_docs' }],
  [/board/, { kind: 'item', key: 'board_report' }],
  [/audit(or)? report/, { kind: 'item', key: 'auditor_report' }],
  [/fs sent|fs status|financial statement/, { kind: 'item', key: 'fs_status' }],
  [/aoc|form ?11/, { kind: 'item', key: 'aoc4' }],
  [/mgt|form ?8/, { kind: 'item', key: 'mgt7a' }],
  [/^itr/, { kind: 'item', key: 'itr' }],
  [/santhosh|senior/, { kind: 'meta', field: 'senior_remarks' }],
  [/client remark/, { kind: 'meta', field: 'client_remarks' }],
  [/^completed$|overall/, { kind: 'meta', field: 'overall' }],
  [/remark/, { kind: 'remarks' }],
];

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cellText = (v: any): string => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') return norm(v.text ?? v.result ?? (v.richText ? v.richText.map((r: any) => r.text).join('') : ''));
  return norm(v);
};
const canonicalName = (s: string) => s.toLowerCase().replace(/private limited/g, 'pvt ltd').replace(/limited/g, 'ltd').replace(/[^a-z0-9]/g, '');

function guessEntity(name: string, raw?: string) {
  const r = (raw || '').toLowerCase();
  const hit = ENTITY_TYPES.find((e) => e.toLowerCase() === r);
  if (hit) return hit;
  if (/llp/.test(r)) return 'LLP';
  if (/opc|one person/.test(r)) return 'One Person Company';
  if (/pvt|private/.test(r)) return 'Private Limited';
  if (/sec.*8|section 8/.test(r)) return 'Section 8 Company';
  if (/partner/.test(r)) return 'Partnership';
  if (/propri/.test(r)) return 'Proprietorship';
  if (/trust/.test(r)) return 'Trust';
  const n = name.toLowerCase();
  if (/\bllp\b/.test(n)) return 'LLP';
  if (/\bopc\b/.test(n)) return 'One Person Company';
  if (/foundation|section 8/.test(n)) return 'Section 8 Company';
  if (/pvt\.?\s*ltd|private limited/.test(n)) return 'Private Limited';
  if (/\bltd\b|limited/.test(n)) return 'Public Limited';
  if (/trust/.test(n)) return 'Trust';
  return 'Private Limited';
}

// ---------- status mappings agreed with the firm (open point 1 in section 9) ----------
// { itemKey: { "lower-cased sheet text": "Standard value" } }; checked before the built-in synonyms.
type Mappings = Record<string, Record<string, string>>;
const normRaw = (raw: string) => raw.toLowerCase().replace(/\s+/g, ' ').trim();
const customMappings = () => getSetting<Mappings>('status_mappings', {});

excel.get('/status-mappings', requirePerm('import'), (_req, res) => res.json(customMappings()));
excel.put('/status-mappings', requirePerm('import'), (req, res) => {
  const body = req.body?.mappings;
  if (!body || typeof body !== 'object') throw bad('mappings is required');
  const next = customMappings();
  let changed = 0;
  for (const [key, vals] of Object.entries(body as Record<string, Record<string, string | null>>)) {
    const item = COMPLIANCE_ITEMS.find((i) => i.key === key);
    if (!item) throw bad(`Unknown compliance column: ${key}`);
    for (const [raw, value] of Object.entries(vals || {})) {
      const r = normRaw(String(raw)).slice(0, 200);
      if (!r) continue;
      if (value == null || value === '') { if (next[key]) delete next[key][r]; }
      else if (!(item.values as readonly string[]).includes(value)) throw bad(`"${value}" is not a valid value for ${item.label}`);
      else (next[key] ??= {})[r] = value;
      changed++;
    }
    if (next[key] && !Object.keys(next[key]).length) delete next[key];
  }
  setSetting('status_mappings', next);
  audit(req.user!.id, 'import.mappings_update', 'settings', null, { changed }, req.ip);
  res.json(next);
});

function mapValue(key: string, raw: string, custom: Mappings = {}): { value: string | null; extra?: string; unmapped?: boolean } {
  if (!raw || /^[-–—]$/.test(raw) || /^n\.?a\.?$/i.test(raw) && key !== 'dpt3' && key !== 'inc20a') return { value: null };
  const item = COMPLIANCE_ITEMS.find((i) => i.key === key)!;
  const lower = normRaw(raw);
  const exact = item.values.find((v) => v.toLowerCase() === lower);
  if (exact) return { value: exact };
  const agreed = custom[key]?.[lower];
  if (agreed && (item.values as readonly string[]).includes(agreed)) return { value: agreed };
  if ((key === 'prev_roc' || key === 'prev_itr') && /last filed/.test(lower)) return { value: 'Last filed in earlier year', extra: raw };
  const syn = STATUS_SYNONYMS[lower];
  if (syn && item.values.includes(syn)) return { value: syn };
  // "Done" for a filing column means Filed
  if (syn === 'Done' && item.values.includes('Filed')) return { value: 'Filed' };
  if (syn === 'Filed' && item.values.includes('Done')) return { value: 'Done' };
  const starts = item.values.find((v) => lower.startsWith(v.toLowerCase()));
  if (starts) return { value: starts, extra: raw };
  return { value: null, extra: raw, unmapped: true };
}

excel.post('/import/compliance', requirePerm('import'), upload.single('file'), async (req, res) => {
  if (!req.file) throw bad('Choose an .xlsx file');
  const fy = String(req.body?.fy || '');
  if (!/^\d{4}-\d{2}$/.test(fy)) throw bad('Select the financial year this sheet belongs to');
  const dryRun = req.body?.dry_run !== 'false';
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(req.file.buffer as any); } catch { throw bad('Could not read the file. Save it as .xlsx and try again.'); }
  const ws = (req.body?.sheet && wb.getWorksheet(String(req.body.sheet))) || wb.worksheets.find((w) => /accounting/i.test(w.name)) || wb.worksheets[0];
  if (!ws) throw bad('The workbook has no sheets');

  // locate header row: the first row (within 15) with a "client"/"name" cell
  let headerRow = 0;
  for (let r = 1; r <= Math.min(15, ws.rowCount); r++) {
    const vals = (ws.getRow(r).values as any[]).map(cellText).map((s) => s.toLowerCase());
    if (vals.some((v) => /^(client|name|client name|name of (the )?client|company( name)?)$/.test(v))) { headerRow = r; break; }
  }
  if (!headerRow) throw bad('Could not find the header row (a column called "Client" or "Name")');
  const headers = (ws.getRow(headerRow).values as any[]).map(cellText);
  const mapping: { col: number; header: string; target: Target }[] = [];
  let lastItem: string | null = null;
  for (let c = 1; c < headers.length; c++) {
    const h = headers[c]; if (!h) continue;
    const lh = h.toLowerCase();
    let target: Target = { kind: 'skip', reason: 'not recognised' };
    // "Remarks" right after a status column belongs to that column (e.g. INC-20A + remarks, DPT-3 + remarks)
    if (/^remarks?$/.test(lh) && lastItem) target = { kind: 'extra', key: lastItem };
    else for (const [re, t] of HEADER_RULES) if (re.test(lh)) { target = t; break; }
    if (target.kind === 'item') lastItem = target.key; else if (target.kind !== 'extra') lastItem = null;
    mapping.push({ col: c, header: h, target });
  }
  if (!mapping.some((m) => m.target.kind === 'client' && m.target.field === 'name')) throw bad('No client name column found');

  const users = all('SELECT id, name FROM users');
  const findUser = (s: string) => {
    const l = s.toLowerCase().trim(); if (!l) return null;
    return users.find((u) => u.name.toLowerCase() === l) || users.find((u) => u.name.toLowerCase().split(' ')[0] === l.split(' ')[0]) || null;
  };
  const existing = all('SELECT id, name FROM clients');
  const byName = new Map(existing.map((c) => [canonicalName(c.name), c.id]));
  const report = { sheet: ws.name, header_row: headerRow, fy, dry_run: dryRun, rows: 0, matched: 0, created: 0, cells: 0,
    mapping: mapping.map((m) => ({ header: m.header, target: m.target })),
    unmapped: {} as Record<string, Record<string, number>>, unknown_users: {} as Record<string, number>, credentials: 0, skipped_rows: 0, errors: [] as string[] };
  const canCred = can(req.user, 'edit_sensitive');
  const custom = customMappings();

  const work = () => {
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get_ = (col: number) => cellText(row.getCell(col).value);
      const nameCol = mapping.find((m) => m.target.kind === 'client' && m.target.field === 'name')!;
      const name = get_(nameCol.col);
      if (!name || /^total/i.test(name)) { report.skipped_rows++; continue; }
      report.rows++;
      const clientFields: Record<string, string> = {}; const items: Record<string, { value: string | null; extra?: string }> = {};
      const meta: Record<string, unknown> = {}; const creds: Record<string, string> = {}; const remarks: string[] = [];
      for (const m of mapping) {
        const v = get_(m.col); if (!v) continue;
        const t = m.target;
        if (t.kind === 'client') clientFields[t.field] = v;
        else if (t.kind === 'item') {
          const mv = mapValue(t.key, v, custom);
          if (mv.unmapped) { report.unmapped[t.key] ??= {}; report.unmapped[t.key][v] = (report.unmapped[t.key][v] || 0) + 1; }
          items[t.key] = { ...items[t.key], ...mv, extra: [items[t.key]?.extra, mv.extra].filter(Boolean).join(' · ') || undefined };
        } else if (t.kind === 'extra') items[t.key] = { value: items[t.key]?.value ?? null, extra: [items[t.key]?.extra, v].filter(Boolean).join(' · ') };
        else if (t.kind === 'meta') {
          if (['assigned_to', 'assigned_intern', 'itr_preparer'].includes(t.field)) {
            const u = findUser(v);
            if (u) meta[t.field] = u.id; else report.unknown_users[v] = (report.unknown_users[v] || 0) + 1;
          } else meta[t.field] = v;
        } else if (t.kind === 'cred') creds[t.field] = v;
        else if (t.kind === 'remarks') remarks.push(v);
      }
      if (dryRun) { if (byName.has(canonicalName(name))) report.matched++; else report.created++; report.cells += Object.keys(items).length; continue; }

      let clientId = byName.get(canonicalName(name));
      const entity = guessEntity(name, clientFields.entity_type);
      const incDate = /^\d{4}-\d{2}-\d{2}$/.test(clientFields.incorporation_date || '') ? clientFields.incorporation_date : null;
      const left = /left/i.test(clientFields.stage || '');
      if (!clientId) {
        const lead = createLead({ name, mobile: clientFields.poc_mobile, email: clientFields.poc_email, referred_by: clientFields.referred_by,
          service_required: 'Migrated from compliance tracker', source: 'Manual', status: 'Converted' }, req.user!.id);
        clientId = insert('clients', { name, entity_type: entity, lead_code: lead.lead_code, origin_lead_id: lead.id, pan: clientFields.pan?.toUpperCase() || null,
          gstin: clientFields.gstin?.toUpperCase() || null, gst_registered: clientFields.gstin ? 1 : 0, cin: clientFields.cin || null,
          incorporation_date: incDate, referred_by: clientFields.referred_by || null, poc_mobile: clientFields.poc_mobile || null,
          poc_email: clientFields.poc_email || null, kyc_status: clientFields.kyc_status || 'Pending', status: left ? 'Left' : 'Active',
          left_reason: left ? 'Marked left in migrated tracker' : null, left_date: left ? fyBounds(fy).start : null,
          assigned_to: (meta.assigned_to as number) ?? null, assigned_intern: (meta.assigned_intern as number) ?? null, itr_preparer: (meta.itr_preparer as number) ?? null,
          onboarded_date: today(), created_by: req.user!.id });
        byName.set(canonicalName(name), clientId);
        report.created++;
      } else report.matched++;
      const client = get('SELECT * FROM clients WHERE id = ?', [clientId]);
      for (const [key, v] of Object.entries(items)) {
        const item = COMPLIANCE_ITEMS.find((i) => i.key === key)!;
        if (!itemApplies(item, client.entity_type)) continue;
        upsertCompliance(clientId, fy, key, v.value, 'import', req.user!.id, null, v.extra);
        report.cells++;
      }
      run('INSERT OR IGNORE INTO compliance_meta (client_id, fy) VALUES (?,?)', [clientId, fy]);
      run(`UPDATE compliance_meta SET assigned_to = COALESCE(?, assigned_to), assigned_intern = COALESCE(?, assigned_intern), itr_preparer = COALESCE(?, itr_preparer),
           payment_remarks = COALESCE(?, payment_remarks), senior_remarks = COALESCE(?, senior_remarks), client_remarks = COALESCE(?, client_remarks)
           WHERE client_id = ? AND fy = ?`,
        [meta.assigned_to ?? null, meta.assigned_intern ?? null, meta.itr_preparer ?? null, meta.payment_remarks ?? null, meta.senior_remarks ?? null,
          meta.client_remarks ?? null, clientId, fy]);
      // old "no response / no response / client will send…" chains become separate dated follow-up entries
      for (const rm of remarks) for (const part of rm.split(/\s*\/\s*/).filter(Boolean))
        insert('followups', { client_id: clientId, fy, topic: 'imported', note: part.slice(0, 2000), user_id: req.user!.id });
      if (canCred && (creds.it_user || creds.it_pass)) { run('UPDATE clients SET it_login_enc = ? WHERE id = ?', [encrypt({ username: creds.it_user || '', password: creds.it_pass || '' }), clientId]); report.credentials++; }
      if (canCred && (creds.gst_user || creds.gst_pass)) { run('UPDATE clients SET gst_login_enc = ? WHERE id = ?', [encrypt({ username: creds.gst_user || '', password: creds.gst_pass || '' }), clientId]); report.credentials++; }
      recomputeOverall(clientId, fy);
    }
  };
  if (dryRun) work(); else tx(work);
  if (!canCred && mapping.some((m) => m.target.kind === 'cred')) report.errors.push('Portal login columns were skipped: you do not have the right to edit portal logins.');
  if (!dryRun) audit(req.user!.id, 'import.compliance', null, null, { fy, rows: report.rows, created: report.created, matched: report.matched });
  res.json(report);
});
