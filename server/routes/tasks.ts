// Sections 5.2, 5.4, 5.5 and 7.2 – tasks, status, ownership/reassignment, payment status.
import { Router } from 'express';
import { all, get, insert, run, update, tx } from '../db.ts';
import {
  assertClientVisible, assertPerm, bad, can, forbidden, notFound, paginate, requireAuth, requirePerm, taskScope,
  str, num, int, bool, date, oneOf, type SessionUser,
} from '../http.ts';
import { TASK_STATUSES, PAYMENT_STATUSES, GST_NATURES } from '../constants.ts';
import { newTaskRef, today } from '../services/periods.ts';
import { audit } from '../services/security.ts';
import { ensureRegistration, logTask, onTaskCompleted, onTaskReopened, reapplyTaskEffects, trackerFy, type TaskRow } from '../services/automation.ts';

export const tasks = Router();
tasks.use(requireAuth);

const TASK_SELECT = `SELECT t.*, a.name AS assignee_name, r.name AS reporting_to_name, cb.name AS created_by_name,
  COALESCE(c.name, l.name) AS client_name, COALESCE(c.lead_code, l.lead_code) AS lead_code, c.entity_type,
  tt.category, tt.auto_kind, tt.auto_target
  FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users r ON r.id = t.reporting_to_id
  LEFT JOIN users cb ON cb.id = t.created_by LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id
  LEFT JOIN task_types tt ON tt.id = t.task_type_id`;

function resolveType(b: any) {
  if (b.task_type_id) {
    const tt = get('SELECT * FROM task_types WHERE id = ?', [Number(b.task_type_id)]);
    if (!tt) throw bad('Unknown nature of work');
    return tt;
  }
  if (str(b.nature_of_work)) return get('SELECT * FROM task_types WHERE name = ?', [b.nature_of_work]) ?? null;
  throw bad('Select the nature of work');
}

export function createTask(b: any, user: SessionUser) {
  if (!b.client_id && !b.lead_id) throw bad('Select a client or lead');
  if (!int(b.assignee_id)) throw bad('Select an assignee');
  const tt = resolveType(b);
  const status = oneOf(b.status ?? 'Pending', TASK_STATUSES, 'Status')!;
  const advance = bool(b.advance_paid) ?? 0;
  if (advance && !(num(b.advance_amount)! > 0)) throw bad('Enter the advance amount');
  if (tt?.auto_kind === 'gst' && !/^\d{4}-\d{2}$/.test(String(b.period_month || ''))) throw bad('Select the GST return period (month)');
  return tx(() => {
    const id = insert('tasks', {
      reference_no: newTaskRef(), task_type_id: tt?.id ?? null, nature_of_work: tt?.name ?? str(b.nature_of_work, 120),
      client_id: int(b.client_id), lead_id: int(b.lead_id), description: str(b.description, 2000),
      assignee_id: int(b.assignee_id), reporting_to_id: int(b.reporting_to_id), due_date: date(b.due_date), docs_received_date: date(b.docs_received_date),
      status, period_fy: tt?.auto_kind === 'compliance' || tt?.category === 'Annual compliance' ? (str(b.period_fy, 7) || trackerFy()) : str(b.period_fy, 7),
      period_month: str(b.period_month, 7), gst_nature: oneOf(b.gst_nature, GST_NATURES, 'GST nature'),
      advance_paid: advance, advance_amount: advance ? num(b.advance_amount) : null, advance_date: advance ? (date(b.advance_date) ?? today()) : null,
      fee_amount: num(b.fee_amount), created_by: user.id,
      srn: str(b.srn, 30), completion_value: str(b.completion_value, 80),
      auditor_period_from: date(b.auditor_period_from), auditor_period_to: date(b.auditor_period_to),
    });
    logTask(id, user.id, 'created', null, status, `Assigned to ${get('SELECT name FROM users WHERE id = ?', [b.assignee_id])?.name ?? '—'}`);
    const task = get<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])!;
    ensureRegistration(task);
    if (status === 'Completed') onTaskCompleted(task, user.id);
    return get(`${TASK_SELECT} WHERE t.id = ?`, [id]);
  });
}

tasks.get('/', (req, res) => {
  const s = taskScope(req);
  const where = [s.sql]; const p: unknown[] = [...s.params];
  const q = req.query as Record<string, string>;
  if (q.mine === '1') { where.push('t.assignee_id = ?'); p.push(req.user!.id); }
  if (q.assignee) { where.push('t.assignee_id = ?'); p.push(Number(q.assignee)); }
  if (q.reporting_to) { where.push('t.reporting_to_id = ?'); p.push(Number(q.reporting_to)); }
  if (q.status) { const st = q.status.split(','); where.push(`t.status IN (${st.map(() => '?').join(',')})`); p.push(...st); }
  if (q.open === '1') where.push(`t.status != 'Completed'`);
  if (q.overdue === '1') { where.push(`t.status != 'Completed' AND t.due_date < ?`); p.push(today()); }
  if (q.client_id) { where.push('t.client_id = ?'); p.push(Number(q.client_id)); }
  if (q.lead_id) { where.push('t.lead_id = ?'); p.push(Number(q.lead_id)); }
  if (q.nature) { where.push('t.nature_of_work = ?'); p.push(q.nature); }
  if (q.category) { where.push('tt.category = ?'); p.push(q.category); }
  if (q.payment_status) { where.push('t.payment_status = ?'); p.push(q.payment_status); }
  if (q.from) { where.push('date(t.created_at) >= ?'); p.push(q.from); }
  if (q.to) { where.push('date(t.created_at) <= ?'); p.push(q.to); }
  if (q.due_from) { where.push('t.due_date >= ?'); p.push(q.due_from); }
  if (q.due_to) { where.push('t.due_date <= ?'); p.push(q.due_to); }
  if (q.q) {
    const like = `%${q.q}%`;
    where.push('(t.reference_no LIKE ? OR t.nature_of_work LIKE ? OR c.name LIKE ? OR l.name LIKE ? OR c.lead_code LIKE ? OR l.lead_code LIKE ? OR t.description LIKE ?)');
    p.push(like, like, like, like, like, like, like);
  }
  const pg = paginate(req, 3000);
  const fromJoin = `FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id LEFT JOIN task_types tt ON tt.id = t.task_type_id WHERE ${where.join(' AND ')}`;
  const summary = get<{ total: number; open: number; overdue: number; completed: number; pay_pending: number }>(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(t.status != 'Completed'), 0) AS open,
            COALESCE(SUM(t.status != 'Completed' AND t.due_date < ?), 0) AS overdue,
            COALESCE(SUM(t.status = 'Completed'), 0) AS completed,
            COALESCE(SUM(t.payment_status = 'Invoice shared – payment pending'), 0) AS pay_pending
     ${fromJoin}`,
    [today(), ...p],
  )!;
  const order = q.sort === 'due' ? 't.due_date IS NULL, t.due_date' : 't.id DESC';
  const rows = all(`${TASK_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  res.json({ rows, total: summary.total, summary, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(summary.total / pg.limit)) });
});

tasks.post('/', requirePerm('create'), (req, res) => {
  if (req.body?.client_id) assertClientVisible(req, Number(req.body.client_id));
  res.status(201).json({ task: createTask(req.body || {}, req.user!) });
});

function visibleTask(req: any, id: number) {
  const s = taskScope(req);
  const t = get(`${TASK_SELECT} WHERE t.id = ? AND ${s.sql}`, [id, ...s.params]);
  if (!t) throw notFound('Task');
  return t;
}

tasks.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  const task = visibleTask(req, id);
  res.json({
    task,
    history: all('SELECT h.*, u.name AS user_name FROM task_history h LEFT JOIN users u ON u.id = h.user_id WHERE task_id = ? ORDER BY h.id DESC', [id]),
    reminders: all('SELECT r.*, u.name AS user_name FROM reminders r LEFT JOIN users u ON u.id = r.user_id WHERE task_id = ? ORDER BY r.id DESC', [id]),
    followups: all('SELECT f.*, u.name AS user_name FROM followups f LEFT JOIN users u ON u.id = f.user_id WHERE task_id = ? ORDER BY f.id DESC', [id]),
    invoice: get(`SELECT i.id, i.invoice_no, i.status, i.total, i.amount_paid FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
      WHERE il.task_id = ? AND i.status != 'Cancelled' LIMIT 1`, [id]) ?? null,
  });
});

const EFFECT_FIELDS = ['completion_value', 'period_fy', 'period_month', 'gst_nature', 'srn', 'auditor_period_from', 'auditor_period_to', 'client_id'];

tasks.patch('/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = visibleTask(req, id);
  const b = req.body || {};
  const u = req.user!;
  const changes: Record<string, unknown> = {};

  // ownership (5.5): anyone with reassign right can change assignee; every change recorded
  for (const f of ['assignee_id', 'reporting_to_id'] as const) {
    if (f in b && Number(b[f] || 0) !== Number(before[f] || 0)) {
      if (f === 'assignee_id' && !int(b[f])) throw bad('A task must have an assignee');
      if (!can(u, 'reassign') && !(can(u, 'edit') && f === 'reporting_to_id')) throw forbidden('You do not have the right to reassign tasks');
      changes[f] = int(b[f]);
      const n = (x: unknown) => (x ? get('SELECT name FROM users WHERE id = ?', [x])?.name : null);
      logTask(id, u.id, f === 'assignee_id' ? 'assignee' : 'reporting_to', n(before[f]), n(changes[f]), str(b.note, 300) ?? undefined);
    }
  }

  // general fields
  const general: Record<string, unknown> = {
    description: str(b.description, 2000), due_date: date(b.due_date), docs_received_date: date(b.docs_received_date),
    completion_value: str(b.completion_value, 80), period_fy: str(b.period_fy, 7), period_month: str(b.period_month, 7),
    gst_nature: b.gst_nature === undefined ? undefined : oneOf(b.gst_nature, GST_NATURES, 'GST nature'), srn: str(b.srn, 30),
    auditor_period_from: date(b.auditor_period_from), auditor_period_to: date(b.auditor_period_to),
    advance_paid: bool(b.advance_paid), advance_amount: num(b.advance_amount), advance_date: date(b.advance_date),
    fee_amount: num(b.fee_amount), client_id: b.client_id === undefined ? undefined : int(b.client_id),
  };
  const touched = Object.entries(general).filter(([k, v]) => v !== undefined && String(v ?? '') !== String(before[k] ?? ''));
  if (touched.length) assertPerm(req, 'edit');
  for (const [k, v] of touched) { changes[k] = v; if (['due_date', 'docs_received_date', 'advance_paid', 'advance_amount', 'client_id'].includes(k)) logTask(id, u.id, k, before[k], v); }
  if (changes.advance_paid === 1 && !(Number(changes.advance_amount ?? before.advance_amount) > 0)) throw bad('Enter the advance amount');
  if (changes.advance_paid === 1 && !before.advance_date && !changes.advance_date) changes.advance_date = today();

  // status (5.2)
  let statusChange: 'complete' | 'reopen' | null = null;
  if ('status' in b && b.status !== before.status) {
    const st = oneOf(b.status, TASK_STATUSES, 'Status')!;
    assertPerm(req, 'edit');
    changes.status = st;
    logTask(id, u.id, 'status', before.status, st, str(b.note, 300) ?? undefined);
    if (st === 'Completed') statusChange = 'complete';
    else if (before.status === 'Completed') statusChange = 'reopen';
  }

  // payment status (5.4) — only once completed
  const billing: Record<string, unknown> = { invoice_no: str(b.invoice_no, 40), invoice_amount: num(b.invoice_amount), invoice_date: date(b.invoice_date),
    txn_date: date(b.txn_date), txn_id: str(b.txn_id, 60) };
  const billingTouched = Object.entries(billing).filter(([k, v]) => v !== undefined && String(v ?? '') !== String(before[k] ?? ''));
  if ('payment_status' in b && b.payment_status !== before.payment_status || billingTouched.length) {
    assertPerm(req, 'billing');
    const onInvoice = get(`SELECT i.invoice_no FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
      WHERE il.task_id = ? AND i.status != 'Cancelled'`, [id]);
    if (onInvoice) throw bad(`This task is billed on invoice ${onInvoice.invoice_no}. Record payments against the invoice in Billing.`);
    const finalStatus = changes.status ?? before.status;
    if (finalStatus !== 'Completed') throw bad('Payment status becomes available once the task is Completed');
    for (const [k, v] of billingTouched) changes[k] = v;
    if ('payment_status' in b && b.payment_status !== before.payment_status) {
      const ps = oneOf(b.payment_status, PAYMENT_STATUSES, 'Payment status')!;
      if (ps === 'Payment done') {
        const td = changes.txn_date ?? before.txn_date, ti = changes.txn_id ?? before.txn_id;
        if (!td || !ti) throw bad('Enter the transaction date and transaction ID to mark payment done');
      }
      changes.payment_status = ps;
      logTask(id, u.id, 'payment_status', before.payment_status, ps, ps === 'Payment done' ? `Txn ${changes.txn_id ?? before.txn_id} on ${changes.txn_date ?? before.txn_date}` : undefined);
    }
  }

  if (!Object.keys(changes).length) return res.json({ task: before });

  tx(() => {
    update('tasks', id, { ...changes, updated_at: new Date().toISOString() });
    const after = get<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])!;
    if (statusChange === 'complete') onTaskCompleted(after, u.id);
    else if (statusChange === 'reopen') onTaskReopened({ ...after, client_id: before.client_id }, u.id);
    else if (after.status === 'Completed' && EFFECT_FIELDS.some((f) => f in changes)) reapplyTaskEffects(after, u.id);
    if ('client_id' in changes || 'lead_id' in changes) ensureRegistration(after);
  });
  res.json({ task: get(`${TASK_SELECT} WHERE t.id = ?`, [id]) });
});

tasks.delete('/:id', requirePerm('delete'), (req, res) => {
  const id = Number(req.params.id);
  const t = visibleTask(req, id);
  tx(() => {
    if (t.status === 'Completed') onTaskReopened(t, req.user!.id);
    run('UPDATE reminders SET task_id = NULL WHERE task_id = ?', [id]);
    run('UPDATE compliance SET task_id = NULL WHERE task_id = ?', [id]);
    run('UPDATE gst_returns SET task_id = NULL WHERE task_id = ?', [id]);
    run('DELETE FROM tasks WHERE id = ?', [id]);
  });
  audit(req.user!.id, 'task.delete', 'task', id, { reference_no: t.reference_no, nature: t.nature_of_work, client_id: t.client_id });
  res.json({ ok: true });
});

tasks.post('/:id/followups', (req, res) => {
  const id = Number(req.params.id);
  const t = visibleTask(req, id);
  if (!str(req.body?.note)) throw bad('Note is required');
  insert('followups', { task_id: id, client_id: t.client_id, lead_id: t.lead_id, note: str(req.body.note, 2000), user_id: req.user!.id, topic: 'task' });
  res.status(201).json({ ok: true });
});
