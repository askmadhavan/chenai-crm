// Sections 2, 3 and 7.5 – client master, directors, group structure, portal logins, individual client dashboard.
import { emit, notify } from '../services/events.ts';
import { Router, type Request } from 'express';
import { all, get, insert, run, update, tx } from '../db.ts';
import {
  assertClientVisible, assertPerm, bad, can, clientScope, notFound, paginate, requireAuth, requirePerm, str, int, bool, date, oneOf,
  PAN_RE, GSTIN_RE, DIN_RE, type SessionUser,
} from '../http.ts';
import { ENTITY_TYPES, GST_RETURN_TYPES, COMPLIANCE_ITEMS, KYC_DOC_STATUSES } from '../constants.ts';
import { kycRecord, syncKycStatus } from '../services/kyc.ts';
import { valuesForMany } from '../services/custom-fields.ts';
import { audit, encrypt, decrypt, maskCredential } from '../services/security.ts';
import { createLead } from '../services/leads.ts';
import { clientStage, entityAge, fyOf, fyBounds, today, monthsOfFy } from '../services/periods.ts';
import { servicesHandled, trackerFy, complianceRow, priorStatuses, computeOverall } from '../services/automation.ts';

export const clients = Router();
clients.use(requireAuth);

const GROUP_RELATIONS = ['Parent company', 'Subsidiary', 'Foreign shareholder'] as const;

function validateClient(b: any, existing?: any) {
  const merged = { ...existing, ...b };
  if (!str(merged.name)) throw bad('Client name is required');
  if (!ENTITY_TYPES.includes(merged.entity_type)) throw bad('Select an entity type');
  if (merged.pan && !PAN_RE.test(String(merged.pan).toUpperCase())) throw bad('PAN must look like ABCDE1234F');
  const gst = bool(merged.gst_registered);
  if (gst) {
    if (!merged.gstin || !merged.gst_reg_date) throw bad('GSTIN and date of GST registration are mandatory when GST registration is Yes');
    if (!GSTIN_RE.test(String(merged.gstin).toUpperCase())) throw bad('GSTIN must be 15 characters, e.g. 33ABCDE1234F1Z5');
  }
  if (merged.status === 'Left' && !str(merged.left_reason)) throw bad('Enter the reason the client left');
}

const CLIENT_FIELDS = (b: any) => ({
  name: str(b.name, 200), entity_type: b.entity_type === undefined ? undefined : oneOf(b.entity_type, ENTITY_TYPES, 'Entity type'),
  registered_address: str(b.registered_address, 500), nature_of_activity: str(b.nature_of_activity, 300),
  pan: b.pan === undefined ? undefined : str(b.pan, 10)?.toUpperCase() ?? null,
  gst_registered: bool(b.gst_registered), gstin: b.gstin === undefined ? undefined : str(b.gstin, 15)?.toUpperCase() ?? null,
  gst_reg_date: date(b.gst_reg_date), gst_scheme: str(b.gst_scheme, 20), incorporation_date: date(b.incorporation_date),
  cin: b.cin === undefined ? undefined : str(b.cin, 25)?.toUpperCase() ?? null, website: str(b.website, 200),
  status: b.status === undefined ? undefined : oneOf(b.status, ['Active', 'Left'] as const, 'Status'),
  left_reason: str(b.left_reason, 500), left_date: date(b.left_date),
  poc_name: str(b.poc_name, 120), poc_mobile: str(b.poc_mobile, 20), poc_email: str(b.poc_email, 120), poc_designation: str(b.poc_designation, 80),
  referred_by: str(b.referred_by, 80), kyc_status: str(b.kyc_status, 30), onboarded_date: date(b.onboarded_date),
  assigned_to: int(b.assigned_to), assigned_intern: int(b.assigned_intern), itr_preparer: int(b.itr_preparer), group_note: str(b.group_note, 500),
});

/** Every client carries a lead code. Clients created directly (not from a lead) get a lead record of their own. */
export function createClient(b: any, user: SessionUser, from?: { leadId: number; leadCode: string }) {
  validateClient(b);
  return tx(() => {
    let origin = from;
    if (!origin) {
      const l = createLead({ name: b.name, mobile: b.poc_mobile, email: b.poc_email, referred_by: b.referred_by,
        service_required: 'Direct client onboarding', source: 'Manual', status: 'Converted' }, user.id);
      origin = { leadId: l.id, leadCode: l.lead_code };
    }
    const id = insert('clients', { ...CLIENT_FIELDS(b), lead_code: origin.leadCode, origin_lead_id: origin.leadId,
      onboarded_date: date(b.onboarded_date) ?? today(), created_by: user.id, status: b.status || 'Active' });
    if (Array.isArray(b.directors)) for (const d of b.directors) if (str(d?.name)) saveDirector(id, d, user);
    if (Array.isArray(b.groups)) for (const g of b.groups) if (str(g?.name)) saveGroup(id, g);
    if (bool(b.gst_registered)) for (const rt of ['GSTR-1', 'GSTR-3B']) run('INSERT OR IGNORE INTO client_gst_types VALUES (?,?)', [id, rt]);
    audit(user.id, 'client.create', 'client', id, { lead_code: origin.leadCode });
    emit('client.created', { id, lead_code: origin.leadCode, name: b.name, entity_type: b.entity_type, pan: b.pan ?? null, gstin: b.gstin ?? null });
    if (int(b.assigned_to)) notify([int(b.assigned_to)], { kind: 'client', title: `New client assigned to you: ${b.name}`, link: `/clients/${id}` }, user.id);
    return id;
  });
}

function saveDirector(clientId: number, d: any, user: SessionUser, id?: number) {
  if (d.pan && !PAN_RE.test(String(d.pan).toUpperCase())) throw bad(`Director PAN must look like ABCDE1234F`);
  if (d.din && !DIN_RE.test(String(d.din))) throw bad('DIN must be 8 digits');
  const row: Record<string, unknown> = {
    name: str(d.name, 120), address: str(d.address, 500), pan: d.pan === undefined ? undefined : str(d.pan, 10)?.toUpperCase() ?? null,
    din: str(d.din, 8), din_active: bool(d.din_active), mobile: str(d.mobile, 20), email: str(d.email, 120), is_poc: bool(d.is_poc),
    dsc_with_earendil: bool(d.dsc_with_earendil), dsc_reg_date: date(d.dsc_reg_date), dsc_expiry_date: date(d.dsc_expiry_date),
  };
  if (d.mca_login?.clear) {
    if (!can(user, 'edit_sensitive')) throw bad('You do not have the right to edit portal logins');
    row.mca_login_enc = null;
    audit(user.id, 'credential.update', 'director', id ?? null, { client_id: clientId, field: 'mca', cleared: true });
  } else if (d.mca_login && (d.mca_login.username || d.mca_login.password)) {
    if (!can(user, 'edit_sensitive')) throw bad('You do not have the right to edit portal logins');
    row.mca_login_enc = encrypt({ username: d.mca_login.username || '', password: d.mca_login.password || '' });
    audit(user.id, 'credential.update', 'director', id ?? null, { client_id: clientId, field: 'mca' });
  }
  if (id) { update('directors', id, row); return id; }
  return insert('directors', { ...row, client_id: clientId, din_active: row.din_active ?? 1 });
}

function saveGroup(clientId: number, g: any) {
  const relation = oneOf(g.relation, GROUP_RELATIONS, 'Relation');
  if (!relation) throw bad('Select the group relation');
  let linked = int(g.linked_client_id);
  if (!linked && g.name) linked = get('SELECT id FROM clients WHERE lower(name) = lower(?) AND id != ?', [g.name, clientId])?.id ?? null;
  let coi_no = str(g.coi_no, 60), coi_date = date(g.coi_date);
  if (linked) {
    // A group company already in the CRM: its certificate of incorporation is its CIN and incorporation date.
    const lc = get<{ cin: string | null; incorporation_date: string | null }>('SELECT cin, incorporation_date FROM clients WHERE id = ?', [linked]);
    coi_no ??= lc?.cin ?? null; coi_date ??= lc?.incorporation_date ?? null;
  }
  return insert('client_groups', { client_id: clientId, relation, name: str(g.name, 200), coi: str(g.coi, 120), coi_no, coi_date, linked_client_id: linked });
}

// ---------- list ----------
clients.get('/', (req, res) => {
  const s = clientScope(req);
  const where = [s.sql]; const p: unknown[] = [...s.params];
  if (req.query.status) { where.push('c.status = ?'); p.push(req.query.status); }
  if (req.query.entity_type) { where.push('c.entity_type = ?'); p.push(req.query.entity_type); }
  if (req.query.gst === 'yes') where.push('c.gst_registered = 1');
  if (req.query.gst === 'no') where.push('c.gst_registered = 0');
  if (req.query.assigned_to) { where.push('c.assigned_to = ?'); p.push(Number(req.query.assigned_to)); }
  if (req.query.q) {
    const q = `%${req.query.q}%`;
    where.push('(c.name LIKE ? OR c.lead_code LIKE ? OR c.pan LIKE ? OR c.gstin LIKE ? OR c.cin LIKE ? OR c.poc_name LIKE ? OR c.poc_mobile LIKE ?)');
    p.push(q, q, q, q, q, q, q);
  }
  const pg = paginate(req, 2000);
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM clients c WHERE ${where.join(' AND ')}`, p)!.n;
  const rows = all(`SELECT c.id, c.lead_code, c.name, c.entity_type, c.status, c.pan, c.gstin, c.gst_registered, c.incorporation_date, c.cin,
      c.poc_name, c.poc_mobile, c.poc_email, c.referred_by, c.kyc_status, c.inc20a_filed, c.auditor_by_earendil, u.name AS assigned_to_name,
      (SELECT COUNT(*) FROM tasks t WHERE t.client_id = c.id AND t.status != 'Completed') AS open_tasks
    FROM clients c LEFT JOIN users u ON u.id = c.assigned_to WHERE ${where.join(' AND ')} ORDER BY c.name LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  const custom = valuesForMany('client');
  res.json({ rows: rows.map((r) => ({ ...r, entity_age: entityAge(r.incorporation_date), custom: custom.get(r.id) ?? {} })), total, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(total / pg.limit)) });
});

clients.post('/', requirePerm('create'), (req, res) => {
  const id = createClient(req.body || {}, req.user!);
  res.status(201).json({ id });
});

// ---------- 7.5 individual client dashboard ----------
clients.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const c = get(`SELECT c.*, a.name AS assigned_to_name, i.name AS assigned_intern_name, p.name AS itr_preparer_name, l.created_at AS lead_date,
      l.source AS lead_source, l.referred_by AS lead_referred_by, l.name AS lead_name, l.id AS lead_id
    FROM clients c LEFT JOIN users a ON a.id = c.assigned_to LEFT JOIN users i ON i.id = c.assigned_intern
    LEFT JOIN users p ON p.id = c.itr_preparer LEFT JOIN leads l ON l.id = c.origin_lead_id WHERE c.id = ?`, [id]);
  const { it_login_enc, gst_login_enc, ...client } = c;
  const fy = String(req.query.fy || fyOf());
  const { start, end } = fyBounds(fy);
  const t = today();

  const tasks = all(`SELECT t.*, a.name AS assignee_name, r.name AS reporting_to_name FROM tasks t
    LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users r ON r.id = t.reporting_to_id
    WHERE t.client_id = ? ORDER BY t.created_at DESC, t.id DESC`, [id]);
  const billedIds = new Set(all(`SELECT il.task_id FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
    WHERE i.client_id = ? AND i.status != 'Cancelled' AND il.task_id IS NOT NULL`, [id]).map((r) => r.task_id));
  const openInv = get(`SELECT COUNT(*) AS n, COALESCE(SUM(total - amount_paid), 0) AS bal FROM invoices WHERE client_id = ? AND status IN ('Issued','Partially paid')`, [id]);
  const legacyPending = tasks.filter((x) => x.payment_status === 'Invoice shared – payment pending' && !billedIds.has(x.id));
  const inFy = tasks.filter((x) => x.created_at.slice(0, 10) >= start && x.created_at.slice(0, 10) <= end);
  const tiles = {
    open: inFy.filter((x) => x.status !== 'Completed').length,
    overdue: inFy.filter((x) => x.status !== 'Completed' && x.due_date && x.due_date < t).length,
    completed: inFy.filter((x) => x.status === 'Completed').length,
    // Open GST invoices, plus older tasks invoiced by hand (invoice no. on the task, not on an invoice record).
    outstanding_count: openInv.n + legacyPending.length,
    outstanding_amount: Math.round((openInv.bal + legacyPending.reduce((s, x) => s + (x.invoice_amount || x.fee_amount || 0), 0)) * 100) / 100,
    unbilled_count: tasks.filter((x) => x.status === 'Completed' && (x.payment_status ?? 'Invoice not shared') === 'Invoice not shared' && !billedIds.has(x.id) && !x.invoice_no).length,
    advance_received: tasks.filter((x) => x.advance_paid).reduce((s, x) => s + (x.advance_amount || 0), 0),
    outstanding_unpriced: legacyPending.filter((x) => !(x.invoice_amount || x.fee_amount)).length,
    // Earliest open due date; an overdue filing is still the next thing due, so it is not skipped.
    next_due: tasks.filter((x) => x.status !== 'Completed' && x.due_date).map((x) => ({ date: x.due_date, what: x.nature_of_work, overdue: x.due_date < t }))
      .sort((a, b) => a.date.localeCompare(b.date))[0] ?? null,
  };
  const history = all(`SELECT h.*, u.name AS user_name, t.reference_no, t.nature_of_work FROM task_history h JOIN tasks t ON t.id = h.task_id
    LEFT JOIN users u ON u.id = h.user_id WHERE t.client_id = ? ORDER BY h.id DESC LIMIT 300`, [id]);
  const directors = all('SELECT * FROM directors WHERE client_id = ? ORDER BY is_poc DESC, id', [id])
    .map(({ mca_login_enc, ...d }) => ({ ...d, mca_login: maskCredential(mca_login_enc) }));
  const groups = all(`SELECT g.*, lc.name AS linked_name, lc.lead_code AS linked_lead_code FROM client_groups g
    LEFT JOIN clients lc ON lc.id = g.linked_client_id WHERE g.client_id = ?`, [id]);
  const groupOf = all(`SELECT g.relation, c.id, c.name, c.lead_code FROM client_groups g JOIN clients c ON c.id = g.client_id WHERE g.linked_client_id = ?`, [id]);
  const siblings = all('SELECT id, name, entity_type, lead_code FROM clients WHERE lead_code = ? AND id != ?', [c.lead_code, id]);

  // current-year GST (7.3 filtered) and compliance (7.4 filtered)
  const gstMonths = monthsOfFy(fy);
  const gst = all('SELECT period, return_type, nature, status, source FROM gst_returns WHERE client_id = ? AND period BETWEEN ? AND ?', [id, gstMonths[0], gstMonths[11]]);
  const gstTypes = all('SELECT return_type FROM client_gst_types WHERE client_id = ?', [id]).map((r) => r.return_type);
  const cfy = String(req.query.cfy || trackerFy());
  const stored = new Map(all('SELECT * FROM compliance WHERE client_id = ? AND fy = ?', [id, cfy]).map((r: any) => [r.item, r]));
  const prior = new Map(all(`SELECT * FROM compliance WHERE client_id = ? AND fy < ? AND item IN ('adt1','inc20a') AND value IS NOT NULL ORDER BY fy`, [id, cfy]).map((r: any) => [r.item, r]));
  const compliance = complianceRow(c, cfy, stored, prior);
  const ps = priorStatuses(id, cfy, c.entity_type);
  if (ps) for (const [k, v] of Object.entries(ps)) if (v && !compliance[k]?.value) compliance[k] = { value: v, source: 'carried' };
  const overall = computeOverall(c, compliance, cfy);

  res.json({
    client: { ...client, entity_age: entityAge(c.incorporation_date), stage: clientStage(c.incorporation_date, cfy, c.status === 'Left'),
      it_login: maskCredential(it_login_enc), gst_login: maskCredential(gst_login_enc) },
    tiles, tasks, history, directors, groups, groupOf, siblings,
    services: servicesHandled(id),
    gst: { fy, months: gstMonths, types: gstTypes, rows: gst },
    compliance: { fy: cfy, row: compliance, overall, items: COMPLIANCE_ITEMS.map((i) => ({ key: i.key, label: c.entity_type === 'LLP' && i.llpLabel ? i.llpLabel : i.label })) },
    reminders: all(`SELECT r.*, tp.name AS template_name, u.name AS user_name FROM reminders r LEFT JOIN templates tp ON tp.id = r.template_id
      LEFT JOIN users u ON u.id = r.user_id WHERE r.client_id = ? ORDER BY r.id DESC LIMIT 100`, [id]),
    followups: all('SELECT f.*, u.name AS user_name FROM followups f LEFT JOIN users u ON u.id = f.user_id WHERE f.client_id = ? ORDER BY f.id DESC LIMIT 200', [id]),
    registration: get('SELECT * FROM registrations WHERE client_id = ?', [id]) ?? null,
    kyc: kycRecord(id),
    permissions: { view_sensitive: can(req.user, 'view_sensitive'), edit_sensitive: can(req.user, 'edit_sensitive') },
  });
});

clients.patch('/:id', requirePerm('edit'), (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const existing = get('SELECT * FROM clients WHERE id = ?', [id]);
  const b = req.body || {};
  if ('lead_code' in b && b.lead_code !== existing.lead_code) throw bad('Lead code cannot be edited');
  for (const k of ['inc20a_filed', 'auditor_by_earendil', 'auditor_period_from', 'auditor_period_to'])
    if (k in b) throw bad(`${k} is updated automatically from completed tasks`);
  if ('kyc_status' in b && get('SELECT 1 FROM kyc_documents WHERE client_id = ? LIMIT 1', [id])) delete b.kyc_status; // derived from the KYC record
  if (b.status === 'Active' && existing.status === 'Left') b.left_reason ??= null;
  validateClient(b, existing);
  const fields = CLIENT_FIELDS(b);
  if (b.status === 'Left' && existing.status !== 'Left' && !b.left_date) fields.left_date = today();
  if (fields.gst_registered === 0) { fields.gstin = fields.gstin ?? null; }
  update('clients', id, { ...fields, updated_at: new Date().toISOString() });
  if (fields.gst_registered === 1 && !existing.gst_registered)
    for (const rt of ['GSTR-1', 'GSTR-3B']) run('INSERT OR IGNORE INTO client_gst_types VALUES (?,?)', [id, rt]);
  audit(req.user!.id, 'client.update', 'client', id, Object.keys(b));
  syncKycStatus(id);
  res.json({ ok: true });
});

// ---------- portal logins (3.3) — encrypted, masked, rights-checked, every view logged ----------
const CRED_FIELDS = { it: 'it_login_enc', gst: 'gst_login_enc' } as const;

clients.post('/:id/credentials/reveal', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  if (!can(req.user, 'view_sensitive')) {
    audit(req.user!.id, 'credential.view_denied', 'client', id, { field: req.body?.field }, req.ip);
    throw bad('You do not have the right to view portal logins');
  }
  const field = String(req.body?.field || '');
  let blob: string | null = null; let label = field;
  if (field in CRED_FIELDS) blob = get(`SELECT ${CRED_FIELDS[field as keyof typeof CRED_FIELDS]} AS v FROM clients WHERE id = ?`, [id])?.v;
  else if (field.startsWith('director:')) {
    const d = get('SELECT name, mca_login_enc FROM directors WHERE id = ? AND client_id = ?', [Number(field.split(':')[1]), id]);
    if (!d) throw notFound('Director');
    blob = d.mca_login_enc; label = `MCA login – ${d.name}`;
  } else throw bad('Unknown credential');
  audit(req.user!.id, 'credential.view', 'client', id, { field: label }, req.ip);
  res.json({ credential: decrypt(blob) });
});

clients.put('/:id/credentials', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  assertPerm(req, 'edit_sensitive');
  const field = String(req.body?.field || '');
  if (!(field in CRED_FIELDS)) throw bad('Unknown credential');
  const v = req.body?.clear ? null : encrypt({ username: str(req.body?.username, 120) || '', password: String(req.body?.password ?? '').slice(0, 200), notes: str(req.body?.notes, 300) });
  run(`UPDATE clients SET ${CRED_FIELDS[field as keyof typeof CRED_FIELDS]} = ? WHERE id = ?`, [v, id]);
  audit(req.user!.id, 'credential.update', 'client', id, { field }, req.ip);
  res.json({ ok: true });
});

// ---------- directors ----------
clients.post('/:id/directors', requirePerm('edit'), (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  if (!str(req.body?.name)) throw bad('Director name is required');
  const did = saveDirector(id, req.body, req.user!);
  syncKycStatus(id);
  res.status(201).json({ id: did });
});
clients.patch('/:id/directors/:did', requirePerm('edit'), (req, res) => {
  const id = Number(req.params.id), did = Number(req.params.did);
  assertClientVisible(req, id);
  if (!get('SELECT 1 FROM directors WHERE id = ? AND client_id = ?', [did, id])) throw notFound('Director');
  saveDirector(id, req.body || {}, req.user!, did);
  syncKycStatus(Number(req.params.id));
  res.json({ ok: true });
});
clients.delete('/:id/directors/:did', requirePerm('delete'), (req, res) => {
  run('DELETE FROM directors WHERE id = ? AND client_id = ?', [Number(req.params.did), Number(req.params.id)]);
  audit(req.user!.id, 'director.delete', 'client', Number(req.params.id), { director_id: Number(req.params.did) });
  run('DELETE FROM kyc_documents WHERE client_id = ? AND director_id = ?', [Number(req.params.id), Number(req.params.did)]);
  syncKycStatus(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- group structure (3.5) ----------
// ---------- KYC record ----------
clients.get('/:id/kyc', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const r = kycRecord(id);
  if (!r) throw notFound('Client');
  res.json(r);
});
clients.put('/:id/kyc', requirePerm('edit'), (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const b = req.body || {};
  const r = kycRecord(id);
  if (!r) throw notFound('Client');
  const directorId = Number(b.director_id || 0);
  const docType = str(b.doc_type, 80);
  if (!docType || !r.items.some((i) => i.director_id === directorId && i.doc_type === docType)) throw bad('Unknown KYC document for this client');
  const status = oneOf(b.status, KYC_DOC_STATUSES, 'KYC status') || 'Pending';
  const received = date(b.received_date) ?? (['Received', 'Verified'].includes(status) ? today() : null);
  run(`INSERT INTO kyc_documents (client_id, director_id, doc_type, status, received_date, note, updated_by) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(client_id, director_id, doc_type) DO UPDATE SET status = excluded.status, received_date = excluded.received_date,
         note = excluded.note, updated_by = excluded.updated_by, updated_at = datetime('now')`,
    [id, directorId, docType, status, status === 'Pending' || status === 'Not applicable' ? null : received, str(b.note, 300), req.user!.id]);
  const kyc_status = syncKycStatus(id);
  audit(req.user!.id, 'kyc.update', 'client', id, { director_id: directorId, doc_type: docType, status });
  res.json({ ok: true, kyc_status });
});

clients.post('/:id/groups', requirePerm('edit'), (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  if (!str(req.body?.name)) throw bad('Name of the parent / subsidiary company is required');
  res.status(201).json({ id: saveGroup(id, req.body) });
});
clients.delete('/:id/groups/:gid', requirePerm('edit'), (req, res) => {
  run('DELETE FROM client_groups WHERE id = ? AND client_id = ?', [Number(req.params.gid), Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------- GST return types tracked for this client ----------
clients.put('/:id/gst-types', requirePerm('edit'), (req, res) => {
  const id = Number(req.params.id);
  const types: string[] = (req.body?.types || []).filter((t: string) => (GST_RETURN_TYPES as readonly string[]).includes(t));
  tx(() => {
    run('DELETE FROM client_gst_types WHERE client_id = ?', [id]);
    for (const t of types) run('INSERT INTO client_gst_types VALUES (?,?)', [id, t]);
  });
  res.json({ ok: true });
});

// ---------- dated follow-up log ----------
clients.post('/:id/followups', (req: Request, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  if (!str(req.body?.note)) throw bad('Note is required');
  const fid = insert('followups', { client_id: id, task_id: int(req.body.task_id), fy: str(req.body.fy, 7), topic: str(req.body.topic, 60),
    note: str(req.body.note, 2000), user_id: req.user!.id });
  res.status(201).json({ id: fid });
});

/** Bulk: change owner / intern / ITR preparer for many clients at once. */
clients.post('/bulk', requirePerm('edit'), (req, res) => {
  const b = req.body || {};
  const ids: number[] = Array.isArray(b.ids) ? [...new Set<number>(b.ids.map(Number).filter(Boolean))].slice(0, 1000) : [];
  if (!ids.length) throw bad('Select at least one client');
  const fields: Record<string, unknown> = {};
  for (const k of ['assigned_to', 'assigned_intern', 'itr_preparer'] as const) if (b[k] !== undefined) fields[k] = int(b[k]);
  if (!Object.keys(fields).length) throw bad('Choose what to change');
  for (const v of Object.values(fields)) if (v && !get('SELECT 1 FROM users WHERE id = ? AND active = 1', [v])) throw bad('Unknown or inactive user');
  const s = clientScope(req);
  let changed = 0;
  tx(() => {
    for (const id of ids) {
      if (!get(`SELECT 1 FROM clients c WHERE c.id = ? AND ${s.sql}`, [id, ...s.params])) continue;
      update('clients', id, { ...fields, updated_at: new Date().toISOString() });
      changed++;
    }
  });
  audit(req.user!.id, 'client.bulk_update', 'client', null, { ids, fields }, req.ip);
  if (fields.assigned_to) notify([fields.assigned_to as number], { kind: 'client', title: `${changed} client${changed === 1 ? '' : 's'} assigned to you by ${req.user!.name}`, link: '/clients' }, req.user!.id);
  res.json({ changed, skipped: ids.length - changed });
});
