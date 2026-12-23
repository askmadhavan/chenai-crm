// Section 5.1 – 5.3: lead creation, assignment, lead-to-entity linking.
import { emit, notify } from '../services/events.ts';
import { Router } from 'express';
import { all, get, run, update, tx } from '../db.ts';
import { assertPerm, bad, can, leadScope, notFound, paginate, requireAuth, requirePerm, str, int } from '../http.ts';
import { LEAD_STATUSES } from '../constants.ts';
import { createLead } from '../services/leads.ts';
import { audit } from '../services/security.ts';
import { createTask } from './tasks.ts';
import { createClient } from './clients.ts';

export const leads = Router();
leads.use(requireAuth);

const LEAD_COLS = `l.*, u.name AS assignee_name, cu.name AS created_by_name,
  (SELECT COUNT(*) FROM clients c WHERE c.origin_lead_id = l.id) AS entity_count,
  (SELECT COUNT(*) FROM tasks t WHERE t.lead_id = l.id) AS task_count`;

leads.get('/', (req, res) => {
  const s = leadScope(req);
  const where = [s.sql]; const p: unknown[] = [...s.params];
  if (req.query.status) { where.push('l.status = ?'); p.push(req.query.status); }
  if (req.query.source) { where.push('l.source = ?'); p.push(req.query.source); }
  if (req.query.referred_by) { where.push('l.referred_by = ?'); p.push(req.query.referred_by); }
  if (req.query.assignee) { where.push('l.assignee_id = ?'); p.push(Number(req.query.assignee)); }
  if (req.query.q) {
    const q = `%${req.query.q}%`;
    where.push('(l.name LIKE ? OR l.lead_code LIKE ? OR l.mobile LIKE ? OR l.email LIKE ? OR l.service_required LIKE ?)'); p.push(q, q, q, q, q);
  }
  const pg = paginate(req, 1000);
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM leads l WHERE ${where.join(' AND ')}`, p)!.n;
  const rows = all(`SELECT ${LEAD_COLS} FROM leads l LEFT JOIN users u ON u.id = l.assignee_id LEFT JOIN users cu ON cu.id = l.created_by
    WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  res.json({ rows, total, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(total / pg.limit)) });
});

leads.post('/', requirePerm('create'), (req, res) => {
  const b = req.body || {};
  if (!str(b.name)) throw bad('Name is required');
  if (!str(b.mobile) && !str(b.email)) throw bad('Enter a mobile number or an email');
  const r = createLead({ name: b.name, mobile: str(b.mobile, 20), email: str(b.email, 120), service_required: str(b.service_required, 300),
    referred_by: str(b.referred_by, 80), referred_by_detail: str(b.referred_by_detail, 200), notes: str(b.notes, 4000),
    assignee_id: int(b.assignee_id), source: 'Manual' }, req.user!.id);
  res.status(201).json(r);
});

export function loadLead(id: number) {
  return get(`SELECT ${LEAD_COLS} FROM leads l LEFT JOIN users u ON u.id = l.assignee_id LEFT JOIN users cu ON cu.id = l.created_by WHERE l.id = ?`, [id]);
}

leads.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  const s = leadScope(req);
  if (!get(`SELECT 1 FROM leads l WHERE l.id = ? AND ${s.sql}`, [id, ...s.params])) throw notFound('Lead');
  res.json({
    lead: loadLead(id),
    entities: all('SELECT id, name, entity_type, status, cin, incorporation_date FROM clients WHERE origin_lead_id = ?', [id]),
    tasks: all(`SELECT t.id, t.reference_no, t.nature_of_work, t.status, t.payment_status, t.due_date, t.advance_paid, t.advance_amount,
      u.name AS assignee_name, t.client_id FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.lead_id = ? ORDER BY t.id DESC`, [id]),
    history: all(`SELECT h.*, u.name AS user_name FROM lead_history h LEFT JOIN users u ON u.id = h.user_id WHERE lead_id = ? ORDER BY h.id DESC`, [id]),
    messages: all('SELECT * FROM lead_messages WHERE lead_id = ? ORDER BY id DESC LIMIT 50', [id]),
    reminders: all('SELECT * FROM reminders WHERE lead_id = ? ORDER BY id DESC LIMIT 50', [id]),
    followups: all('SELECT f.*, u.name AS user_name FROM followups f LEFT JOIN users u ON u.id = f.user_id WHERE f.lead_id = ? ORDER BY f.id DESC', [id]),
  });
});

const logLead = (leadId: number, userId: number, field: string, o: unknown, n: unknown, note?: string) =>
  run('INSERT INTO lead_history (lead_id, user_id, field, old_value, new_value, note) VALUES (?,?,?,?,?,?)',
    [leadId, userId, field, o == null ? null : String(o), n == null ? null : String(n), note ?? null]);

leads.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  const l = get('SELECT * FROM leads WHERE id = ?', [id]);
  if (!l) throw notFound('Lead');
  const b = req.body || {};
  if ('lead_code' in b && b.lead_code !== l.lead_code) throw bad('Lead code cannot be edited');
  const changes: Record<string, unknown> = {};
  const editable = ['name', 'mobile', 'email', 'service_required', 'referred_by', 'referred_by_detail', 'notes'];
  if (editable.some((k) => k in b)) assertPerm(req, 'edit');
  for (const k of editable) if (k in b) changes[k] = str(b[k], k === 'notes' ? 4000 : 300);
  if ('assignee_id' in b && Number(b.assignee_id || 0) !== Number(l.assignee_id || 0)) {
    if (l.assignee_id) assertPerm(req, 'reassign'); else assertPerm(req, 'edit');
    changes.assignee_id = int(b.assignee_id);
    const names = (uid: unknown) => (uid ? get('SELECT name FROM users WHERE id = ?', [uid])?.name : null);
    logLead(id, req.user!.id, 'assignee', names(l.assignee_id), names(changes.assignee_id));
    if (l.status === 'New' && changes.assignee_id) changes.status = 'Assigned';
  }
  if ('status' in b && b.status !== l.status) {
    if (!LEAD_STATUSES.includes(b.status)) throw bad('Invalid status');
    if (b.status === 'Dropped') { assertPerm(req, 'delete'); if (!str(b.drop_reason)) throw bad('Enter the reason for dropping the lead'); changes.drop_reason = str(b.drop_reason, 300); }
    changes.status = b.status;
    logLead(id, req.user!.id, 'status', l.status, b.status, str(b.drop_reason, 300) ?? undefined);
  }
  for (const k of editable) if (k in changes && changes[k] !== l[k]) logLead(id, req.user!.id, k, l[k], changes[k]);
  update('leads', id, { ...changes, updated_at: new Date().toISOString() });
  if (changes.assignee_id) {
    notify([changes.assignee_id as number], { kind: 'lead', title: `Lead assigned to you: ${l.name}`, body: `${l.lead_code} · ${l.service_required ?? ''}`, link: `/leads?open=${id}` }, req.user!.id);
    emit('lead.assigned', { id, lead_code: l.lead_code, name: l.name, assignee_id: changes.assignee_id });
  }
  res.json({ lead: loadLead(id) });
});

/** 5.2 – assignment creates the work item (task) carrying advance, nature of service, assignee and status. */
leads.post('/:id/assign', requirePerm('create'), (req, res) => {
  const id = Number(req.params.id);
  const l = get('SELECT * FROM leads WHERE id = ?', [id]);
  if (!l) throw notFound('Lead');
  if (l.status === 'Dropped') throw bad('This lead was dropped. Re-open it before assigning work.');
  const b = req.body || {};
  const task = tx(() => {
    const t = createTask({ ...b, lead_id: id, client_id: b.client_id ?? null }, req.user!);
    if (l.status === 'New') { run(`UPDATE leads SET status = 'Assigned', assignee_id = COALESCE(assignee_id, ?) WHERE id = ?`, [t.assignee_id, id]); logLead(id, req.user!.id, 'status', 'New', 'Assigned', `Task ${t.reference_no}`); }
    return t;
  });
  res.status(201).json({ task });
});

/** 5.3 – link the individual lead to a (new) registered entity; the entity keeps the original lead code. */
leads.post('/:id/convert', requirePerm('create'), (req, res) => {
  const id = Number(req.params.id);
  const l = get('SELECT * FROM leads WHERE id = ?', [id]);
  if (!l) throw notFound('Lead');
  const b = req.body || {};
  const result = tx(() => {
    let clientId: number;
    if (b.existing_client_id) {
      clientId = Number(b.existing_client_id);
      const c = get('SELECT * FROM clients WHERE id = ?', [clientId]);
      if (!c) throw notFound('Client');
      if (c.origin_lead_id && c.origin_lead_id !== id) throw bad(`That client already originates from lead ${c.lead_code}`);
      // client was created independently; adopt this lead's code is not allowed (codes are immutable) — just link history
      run('UPDATE clients SET origin_lead_id = ? WHERE id = ? AND origin_lead_id IS NULL', [id, clientId]);
    } else {
      clientId = createClient({ poc_name: l.name, poc_mobile: l.mobile, poc_email: l.email, referred_by: l.referred_by, ...b }, req.user!, { leadId: id, leadCode: l.lead_code });
    }
    // move work done for the individual onto the entity (keeps history; tasks keep lead_id too)
    const moveTasks = b.move_tasks !== false;
    if (moveTasks) run('UPDATE tasks SET client_id = ? WHERE lead_id = ? AND client_id IS NULL', [clientId, id]);
    run('UPDATE registrations SET client_id = ? WHERE lead_id = ? AND client_id IS NULL', [clientId, id]);
    run(`UPDATE leads SET status = 'Converted', updated_at = datetime('now') WHERE id = ?`, [id]);
    const cname = get('SELECT name FROM clients WHERE id = ?', [clientId]).name;
    logLead(id, req.user!.id, 'linked_entity', null, cname, 'Lead linked to registered entity');
    audit(req.user!.id, 'lead.convert', 'lead', id, { client_id: clientId }, req.ip);
    return clientId;
  });
  res.status(201).json({ client_id: result });
});

leads.post('/:id/followups', (req, res) => {
  const id = Number(req.params.id);
  if (!str(req.body?.note)) throw bad('Note is required');
  run('INSERT INTO followups (lead_id, note, user_id, topic) VALUES (?,?,?,?)', [id, str(req.body.note, 2000), req.user!.id, str(req.body.topic, 60) ?? 'lead']);
  res.status(201).json({ ok: true });
});

