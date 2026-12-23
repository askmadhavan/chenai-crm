// Section 7.1, 7.3, 7.4 – company registration, GST and annual compliance dashboards.
import { Router } from 'express';
import { all, get, run, insert, update } from '../db.ts';
import { assertPerm, bad, clientScope, notFound, requireAuth, slicePage, str, int, date, oneOf } from '../http.ts';
import { COMPLIANCE_ITEMS, GST_STATUSES, GST_NATURES, REG_STEP_STATUSES, REG_STEPS, itemApplies } from '../constants.ts';
import { clientStage, fyOf, monthsOfFy, today, fyBounds } from '../services/periods.ts';
import { complianceRow, computeOverall, priorStatuses, recomputeOverall, trackerFy, upsertCompliance } from '../services/automation.ts';
import { audit } from '../services/security.ts';

export const dashboards = Router();
dashboards.use(requireAuth);

// ============ 7.1 Company registration ============
dashboards.get('/registrations', (req, res) => {
  const where: string[] = ['1=1']; const p: unknown[] = [];
  if (req.query.overall) { where.push('r.overall = ?'); p.push(req.query.overall); }
  if (req.query.handled_by) { where.push('r.handled_by = ?'); p.push(Number(req.query.handled_by)); }
  const rows = all(`SELECT r.*, COALESCE(c.name, r.proposed_name) AS client_name, c.id AS client_id_ref,
      COALESCE(c.poc_mobile, l.mobile) AS mobile, COALESCE(c.poc_email, l.email) AS email, COALESCE(l.referred_by, c.referred_by) AS referred_by,
      COALESCE(c.lead_code, l.lead_code) AS lead_code, u.name AS handled_by_name
    FROM registrations r LEFT JOIN clients c ON c.id = r.client_id LEFT JOIN leads l ON l.id = r.lead_id LEFT JOIN users u ON u.id = r.handled_by
    WHERE ${where.join(' AND ')} ORDER BY r.overall = 'Completed', r.id DESC`, p);
  const summary: Record<string, Record<string, number>> = {};
  for (const s of REG_STEPS) {
    summary[s.key] = Object.fromEntries(REG_STEP_STATUSES.map((v) => [v, 0]));
    for (const r of rows) summary[s.key][r[s.key]] = (summary[s.key][r[s.key]] || 0) + 1;
  }
  const paged = slicePage(rows, req);
  res.json({ ...paged, summary });
});

dashboards.post('/registrations', (req, res) => {
  assertPerm(req, 'create');
  const b = req.body || {};
  if (!str(b.proposed_name)) throw bad('Enter the proposed company name');
  const id = insert('registrations', { proposed_name: str(b.proposed_name, 200), entity_type: str(b.entity_type, 40), lead_id: int(b.lead_id),
    client_id: int(b.client_id), docs_received_date: date(b.docs_received_date), handled_by: int(b.handled_by) });
  res.status(201).json({ id });
});

dashboards.patch('/registrations/:id', (req, res) => {
  assertPerm(req, 'edit');
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM registrations WHERE id = ?', [id])) throw notFound('Registration');
  const b = req.body || {};
  const row: Record<string, unknown> = { docs_received_date: date(b.docs_received_date), handled_by: int(b.handled_by), remarks: str(b.remarks, 1000),
    proposed_name: str(b.proposed_name, 200) ?? undefined };
  for (const s of REG_STEPS) if (b[s.key] !== undefined) row[s.key] = oneOf(b[s.key], REG_STEP_STATUSES, s.label);
  update('registrations', id, { ...row, updated_at: new Date().toISOString() });
  res.json({ ok: true });
});

// ============ 7.3 GST ============
const QUARTER_END = ['06', '09', '12', '03'];
function isDue(rt: string, month: string, scheme: string | null) {
  const mm = month.slice(5);
  if (['GSTR-9', 'GSTR-9C', 'GSTR-4'].includes(rt)) return mm === '03';
  if (rt === 'CMP-08') return QUARTER_END.includes(mm);
  if (scheme === 'QRMP' && ['GSTR-1', 'GSTR-3B'].includes(rt)) return QUARTER_END.includes(mm);
  if (rt === 'IFF') return scheme === 'QRMP' && !QUARTER_END.includes(mm);
  return true;
}

export function buildGst(req: any) {
  const fy = String(req.query.fy || fyOf());
  const months = monthsOfFy(fy);
  const curMonth = today().slice(0, 7);
  const s = clientScope(req);
  const where = [s.sql, `(c.gst_registered = 1 OR EXISTS (SELECT 1 FROM gst_returns g WHERE g.client_id = c.id))`]; const p: unknown[] = [...s.params];
  if (req.query.status !== 'all') where.push(`c.status = 'Active'`);
  if (req.query.assigned_to) { where.push('c.assigned_to = ?'); p.push(Number(req.query.assigned_to)); }
  if (req.query.q) { where.push('(c.name LIKE ? OR c.gstin LIKE ? OR c.lead_code LIKE ?)'); const q = `%${req.query.q}%`; p.push(q, q, q); }
  const clients = all(`SELECT c.id, c.name, c.lead_code, c.gstin, c.gst_reg_date, c.gst_scheme, c.status FROM clients c WHERE ${where.join(' AND ')} ORDER BY c.name`, p);
  const ids = clients.map((c) => c.id);
  const returns = ids.length ? all(`SELECT * FROM gst_returns WHERE period BETWEEN ? AND ? AND client_id IN (${ids.join(',')})`, [months[0], months[11]]) : [];
  const types = ids.length ? all(`SELECT * FROM client_gst_types WHERE client_id IN (${ids.join(',')})`) : [];
  const typeMap = new Map<number, string[]>();
  for (const t of types) typeMap.set(t.client_id, [...(typeMap.get(t.client_id) || []), t.return_type]);
  const retMap = new Map(returns.map((r) => [`${r.client_id}|${r.period}|${r.return_type}`, r]));
  const counts: Record<string, Record<string, number>> = {};
  const rows = clients.map((c) => {
    const rts = (typeMap.get(c.id) || ['GSTR-1', 'GSTR-3B']).sort();
    const regMonth = c.gst_reg_date ? c.gst_reg_date.slice(0, 7) : null;
    const lines = rts.map((rt) => ({
      return_type: rt,
      cells: months.map((m) => {
        const r = retMap.get(`${c.id}|${m}|${rt}`);
        if (r) return { status: r.status, nature: r.nature, source: r.source };
        if (regMonth && m < regMonth) return { status: 'NA' };
        if (!isDue(rt, m, c.gst_scheme)) return { status: '—' };
        if (m > curMonth) return { status: null };
        return { status: 'Not filed', source: 'default' };
      }),
    }));
    for (const l of lines) l.cells.forEach((cell, i) => {
      if (!cell.status || cell.status === 'NA' || cell.status === '—') return;
      counts[months[i]] ??= { Filed: 0, 'Not filed': 0, 'Tax payment pending': 0 };
      counts[months[i]][cell.status] = (counts[months[i]][cell.status] || 0) + 1;
    });
    return { ...c, lines };
  });
  return { fy, months, rows, counts };
}

dashboards.get('/gst', (req, res) => {
  const { fy, months, rows, counts } = buildGst(req);
  const paged = slicePage(rows, req);
  res.json({ fy, months, ...paged, counts });
});

dashboards.put('/gst', (req, res) => {
  assertPerm(req, 'edit');
  const b = req.body || {};
  const clientId = int(b.client_id);
  if (!clientId || !/^\d{4}-\d{2}$/.test(String(b.period)) || !str(b.return_type)) throw bad('client_id, period and return_type are required');
  const status = oneOf(b.status, GST_STATUSES, 'Status');
  if (!status) { run('DELETE FROM gst_returns WHERE client_id = ? AND period = ? AND return_type = ?', [clientId, b.period, b.return_type]); return res.json({ ok: true }); }
  run(`INSERT INTO gst_returns (client_id, period, return_type, nature, status, source, updated_by) VALUES (?,?,?,?,?, 'manual', ?)
       ON CONFLICT(client_id, period, return_type) DO UPDATE SET status = excluded.status, nature = COALESCE(excluded.nature, gst_returns.nature),
       source = 'manual', updated_by = excluded.updated_by, updated_at = datetime('now')`,
    [clientId, b.period, b.return_type, oneOf(b.nature, GST_NATURES, 'Nature') ?? null, status, req.user!.id]);
  run('INSERT OR IGNORE INTO client_gst_types VALUES (?,?)', [clientId, b.return_type]);
  res.json({ ok: true });
});

// ============ 7.4 Annual compliance tracker ============
const ITEM = Object.fromEntries(COMPLIANCE_ITEMS.map((i) => [i.key, i]));

export function buildCompliance(req: any) {
  const fy = String(req.query.fy || trackerFy());
  const { start } = fyBounds(fy);
  const s = clientScope(req);
  const where = [s.sql, `(c.status = 'Active' OR c.left_date IS NULL OR c.left_date >= ?)`, `(c.incorporation_date IS NULL OR c.incorporation_date <= ?)`];
  const p: unknown[] = [...s.params, start, fyBounds(fy).end];
  if (req.query.entity_type) { where.push('c.entity_type = ?'); p.push(req.query.entity_type); }
  if (req.query.q) { where.push('(c.name LIKE ? OR c.lead_code LIKE ?)'); const q = `%${req.query.q}%`; p.push(q, q); }
  const clients = all(`SELECT c.* FROM clients c WHERE ${where.join(' AND ')} ORDER BY c.name`, p);
  const ids = clients.map((c) => c.id);
  const inIds = ids.length ? ids.join(',') : '0';
  const stored = all(`SELECT * FROM compliance WHERE fy = ? AND client_id IN (${inIds})`, [fy]);
  const prior = all(`SELECT * FROM compliance WHERE fy < ? AND item IN ('adt1','inc20a') AND value IS NOT NULL AND client_id IN (${inIds}) ORDER BY fy`, [fy]);
  const metas = all(`SELECT * FROM compliance_meta WHERE fy = ? AND client_id IN (${inIds})`, [fy]);
  const lastFollow = all(`SELECT f.client_id, f.note, f.at, u.name AS user_name FROM followups f LEFT JOIN users u ON u.id = f.user_id
    WHERE f.id IN (SELECT MAX(id) FROM followups WHERE client_id IN (${inIds}) AND (fy = ? OR fy IS NULL) GROUP BY client_id)`, [fy]);
  const users = new Map(all('SELECT id, name FROM users').map((u) => [u.id, u.name]));
  const group = <T extends { client_id: number }>(rows: T[]) => { const m = new Map<number, T[]>(); for (const r of rows) m.set(r.client_id, [...(m.get(r.client_id) || []), r]); return m; };
  const storedBy = group(stored), priorBy = group(prior);
  const metaBy = new Map(metas.map((m) => [m.client_id, m])), followBy = new Map(lastFollow.map((f) => [f.client_id, f]));
  const parentOf = new Map(all(`SELECT g.client_id, g.name FROM client_groups g WHERE g.relation = 'Parent company'`).map((g) => [g.client_id, g.name]));

  let rows = clients.map((c) => {
    const st = new Map((storedBy.get(c.id) || []).map((r) => [r.item, r]));
    const pr = new Map((priorBy.get(c.id) || []).map((r) => [r.item, r]));
    const row = complianceRow(c, fy, st, pr);
    const ps = priorStatuses(c.id, fy, c.entity_type);
    if (ps) for (const [k, v] of Object.entries(ps)) if (v && !row[k]?.value && !row[k]?.na) row[k] = { value: v, source: 'carried' };
    const meta = metaBy.get(c.id) || {};
    const stage = clientStage(c.incorporation_date, fy, c.status === 'Left' && (!c.left_date || c.left_date <= fyBounds(fy).end));
    const overall = meta.overall_override || computeOverall(c, row, fy);
    const assigned = meta.assigned_to ?? c.assigned_to, intern = meta.assigned_intern ?? c.assigned_intern, prep = meta.itr_preparer ?? c.itr_preparer;
    return {
      client_id: c.id, name: c.name, lead_code: c.lead_code, entity_type: c.entity_type, referred_by: c.referred_by, group: parentOf.get(c.id) ?? null,
      stage, assigned_to: assigned, assigned_to_name: users.get(assigned) ?? null, assigned_intern: intern, assigned_intern_name: users.get(intern) ?? null,
      itr_preparer: prep, itr_preparer_name: users.get(prep) ?? null,
      cells: row, overall, overall_source: meta.overall_override ? 'manual' : 'auto',
      payment_remarks: meta.payment_remarks ?? null, senior_remarks: meta.senior_remarks ?? null, client_remarks: meta.client_remarks ?? null,
      last_followup: followBy.get(c.id) ?? null,
    };
  });
  // filters that depend on computed values
  const q = req.query;
  if (q.assigned_to) rows = rows.filter((r) => String(r.assigned_to) === String(q.assigned_to) || String(r.assigned_intern) === String(q.assigned_to));
  if (q.stage) rows = rows.filter((r) => r.stage === q.stage);
  if (q.payment) rows = rows.filter((r) => (r.cells.annual_fee?.value || '(blank)') === q.payment);
  if (q.overall) rows = rows.filter((r) => (r.overall || '(blank)') === q.overall);
  if (q.item && q.value) rows = rows.filter((r) => { const c = r.cells[q.item]; return c && !c.na && (c.value || '(blank)') === q.value; });

  // summary counts per column (spec: "72 INC-20A not filed, 140 clients with docs pending")
  const summary: Record<string, Record<string, number>> = {};
  for (const item of COMPLIANCE_ITEMS) {
    const m: Record<string, number> = {};
    for (const r of rows) { const c = r.cells[item.key]; if (!c || c.na) continue; const v = c.value || '(blank)'; m[v] = (m[v] || 0) + 1; }
    summary[item.key] = m;
  }
  summary.overall = {};
  for (const r of rows) { const v = r.overall || '(blank)'; summary.overall[v] = (summary.overall[v] || 0) + 1; }
  summary.stage = {};
  for (const r of rows) summary.stage[r.stage] = (summary.stage[r.stage] || 0) + 1;
  return { fy, rows, summary, items: COMPLIANCE_ITEMS };
}

dashboards.get('/compliance', (req, res) => {
  const data = buildCompliance(req);
  const paged = slicePage(data.rows, req);
  res.json({ ...data, ...paged });
});

dashboards.put('/compliance/cell', (req, res) => {
  assertPerm(req, 'edit');
  const b = req.body || {};
  const clientId = int(b.client_id)!; const fy = String(b.fy || ''); const item = ITEM[b.item];
  if (!clientId || !/^\d{4}-\d{2}$/.test(fy) || !item) throw bad('client_id, fy and a valid item are required');
  if (item.key === 'kyc') throw bad('KYC status is maintained in the client master');
  const c = get('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!c) throw notFound('Client');
  if (!itemApplies(item, c.entity_type)) throw bad(`${item.label} does not apply to ${c.entity_type}`);
  const value = b.value === null || b.value === '' ? null : String(b.value);
  if (value !== null && !item.values.includes(value)) throw bad(`${item.label} must be one of: ${item.values.join(', ')}`);
  upsertCompliance(clientId, fy, item.key, value, 'manual', req.user!.id, null, str(b.extra, 300) ?? undefined);
  if (b.note) insert('followups', { client_id: clientId, fy, topic: item.key, note: str(b.note, 2000), user_id: req.user!.id });
  recomputeOverall(clientId, fy);
  audit(req.user!.id, 'compliance.update', 'client', clientId, { fy, item: item.key, value });
  res.json({ ok: true });
});

dashboards.put('/compliance/meta', (req, res) => {
  assertPerm(req, 'edit');
  const b = req.body || {};
  const clientId = int(b.client_id)!; const fy = String(b.fy || '');
  if (!clientId || !/^\d{4}-\d{2}$/.test(fy)) throw bad('client_id and fy are required');
  run('INSERT OR IGNORE INTO compliance_meta (client_id, fy) VALUES (?,?)', [clientId, fy]);
  const fields: Record<string, unknown> = {};
  for (const k of ['assigned_to', 'assigned_intern', 'itr_preparer']) if (k in b) fields[k] = int(b[k]);
  for (const k of ['payment_remarks', 'senior_remarks', 'client_remarks']) if (k in b) fields[k] = str(b[k], 1000);
  if ('overall_override' in b) fields.overall_override = b.overall_override ? oneOf(b.overall_override, ['Pending', 'Ready to file', 'ITR only pending', 'Completed'] as const, 'Overall') : null;
  const keys = Object.keys(fields);
  if (keys.length) run(`UPDATE compliance_meta SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE client_id = ? AND fy = ?`, [...keys.map((k) => fields[k]), clientId, fy]);
  res.json({ ok: true });
});
