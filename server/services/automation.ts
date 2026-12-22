// Section 8 – automation rules. Everything here is system-driven; nothing in this file is reachable
// from a manual "set field" endpoint. Each function is idempotent so it can be re-run safely.
import { all, get, run, insert, getSetting } from '../db.ts';
import { COMPLIANCE_ITEMS, itemApplies, isCompany, isLLP } from '../constants.ts';
import { clientStage, fyOf, prevFy, today } from './periods.ts';

export interface TaskRow {
  id: number; reference_no: string; task_type_id: number | null; nature_of_work: string;
  client_id: number | null; lead_id: number | null; status: string; completed_at: string | null;
  completion_value: string | null; period_fy: string | null; period_month: string | null; gst_nature: string | null;
  srn: string | null; auditor_period_from: string | null; auditor_period_to: string | null;
  payment_status: string | null; assignee_id: number | null; docs_received_date: string | null;
  advance_paid: number; invoice_amount: number | null;
}
interface TaskType { id: number; name: string; category: string; auto_kind: string | null; auto_target: string | null; auto_value: string | null; client_flags: string }

export const trackerFy = () => getSetting<string>('tracker_fy', prevFy(fyOf()));

const typeOf = (t: TaskRow) => (t.task_type_id ? get<TaskType>('SELECT * FROM task_types WHERE id = ?', [t.task_type_id]) : undefined);

export function logTask(taskId: number, userId: number | null, field: string, oldV: unknown, newV: unknown, note?: string) {
  run('INSERT INTO task_history (task_id, user_id, field, old_value, new_value, note) VALUES (?,?,?,?,?,?)',
    [taskId, userId, field, oldV == null ? null : String(oldV), newV == null ? null : String(newV), note ?? null]);
}

/** Rule: Task status set to Completed → payment status enabled, default "Invoice not shared"; plus cascades. */
export function onTaskCompleted(task: TaskRow, userId: number | null) {
  if (!task.payment_status) {
    run(`UPDATE tasks SET payment_status = 'Invoice not shared' WHERE id = ?`, [task.id]);
    logTask(task.id, null, 'payment_status', null, 'Invoice not shared', 'Auto: task completed');
  }
  if (!task.completed_at) run('UPDATE tasks SET completed_at = ? WHERE id = ?', [today(), task.id]);
  applyTaskEffects(task, userId);
}

/** Task re-opened: withdraw what this task set automatically. */
export function onTaskReopened(task: TaskRow, userId: number | null) {
  run('UPDATE tasks SET completed_at = NULL WHERE id = ?', [task.id]);
  if (task.payment_status === 'Invoice not shared') {
    run('UPDATE tasks SET payment_status = NULL WHERE id = ?', [task.id]);
    logTask(task.id, null, 'payment_status', 'Invoice not shared', null, 'Auto: task re-opened');
  }
  run(`UPDATE compliance SET value = NULL, source = 'auto', task_id = NULL, updated_at = datetime('now'), updated_by = ? WHERE task_id = ? AND source = 'auto'`, [userId, task.id]);
  run(`UPDATE gst_returns SET status = 'Not filed', source = 'auto', task_id = NULL, updated_at = datetime('now') WHERE task_id = ?`, [task.id]);
  if (task.client_id) {
    recomputeClientFlags(task.client_id);
    if (task.period_fy) recomputeOverall(task.client_id, task.period_fy);
  }
}

function applyTaskEffects(task: TaskRow, userId: number | null) {
  const type = typeOf(task);
  if (!type) return;
  const value = task.completion_value || type.auto_value;

  if (type.auto_kind === 'compliance' && task.client_id && type.auto_target) {
    const fy = task.period_fy || trackerFy();
    upsertCompliance(task.client_id, fy, type.auto_target, value, 'auto', userId, task.id,
      type.auto_target === 'adt1' && task.srn ? task.srn : undefined);
    recomputeOverall(task.client_id, fy);
  }
  if (type.auto_kind === 'gst' && task.client_id && type.auto_target) {
    const period = task.period_month || today().slice(0, 7);
    run(`INSERT INTO gst_returns (client_id, period, return_type, nature, status, source, task_id, updated_by)
         VALUES (?,?,?,?,?, 'auto', ?, ?)
         ON CONFLICT(client_id, period, return_type) DO UPDATE SET status = excluded.status,
           nature = COALESCE(excluded.nature, gst_returns.nature), source = 'auto', task_id = excluded.task_id,
           updated_by = excluded.updated_by, updated_at = datetime('now')`,
      [task.client_id, period, type.auto_target, task.gst_nature, value || 'Filed', task.id, userId]);
    run('INSERT OR IGNORE INTO client_gst_types (client_id, return_type) VALUES (?,?)', [task.client_id, type.auto_target]);
  }
  if (type.auto_kind === 'registration' && type.auto_target) {
    const reg = ensureRegistration(task);
    if (reg) {
      run(`UPDATE registrations SET ${type.auto_target} = ?, updated_at = datetime('now') WHERE id = ?`, [value || 'Completed', reg]);
    }
  }
  if (task.client_id) recomputeClientFlags(task.client_id);
}

/** 7.1 – a registration row exists for every lead/client that has a Registration-category task. */
export function ensureRegistration(task: Pick<TaskRow, 'client_id' | 'lead_id' | 'assignee_id' | 'docs_received_date'> & { task_type_id: number | null }): number | null {
  const type = task.task_type_id ? get<TaskType>('SELECT * FROM task_types WHERE id = ?', [task.task_type_id]) : undefined;
  if (!type || type.category !== 'Registration') return null;
  let reg = task.client_id
    ? get<{ id: number }>('SELECT id FROM registrations WHERE client_id = ?', [task.client_id])
    : undefined;
  if (!reg && task.lead_id) reg = get<{ id: number }>('SELECT id FROM registrations WHERE lead_id = ? AND client_id IS NULL', [task.lead_id])
    || get<{ id: number }>('SELECT id FROM registrations WHERE lead_id = ?', [task.lead_id]);
  if (reg) {
    run(`UPDATE registrations SET docs_received_date = COALESCE(docs_received_date, ?), handled_by = COALESCE(handled_by, ?) WHERE id = ?`,
      [task.docs_received_date, task.assignee_id, reg.id]);
    return reg.id;
  }
  const name = task.client_id
    ? get<{ name: string; entity_type: string }>('SELECT name, entity_type FROM clients WHERE id = ?', [task.client_id])
    : get<{ name: string }>('SELECT name FROM leads WHERE id = ?', [task.lead_id]);
  if (!name) return null;
  return insert('registrations', {
    lead_id: task.lead_id ?? (task.client_id ? get<{ origin_lead_id: number }>('SELECT origin_lead_id FROM clients WHERE id = ?', [task.client_id])?.origin_lead_id : null),
    client_id: task.client_id, proposed_name: name.name, entity_type: (name as any).entity_type ?? null,
    docs_received_date: task.docs_received_date, handled_by: task.assignee_id,
  });
}

/** Rule: INC-20A / auditor appointment completed → client master fields. Derived from tasks so it self-heals. */
export function recomputeClientFlags(clientId: number) {
  const done = all<TaskRow & { client_flags: string; type_name: string }>(
    `SELECT t.*, tt.client_flags, tt.name AS type_name FROM tasks t JOIN task_types tt ON tt.id = t.task_type_id
     WHERE t.client_id = ? AND t.status = 'Completed' ORDER BY t.completed_at`, [clientId]);
  const client = get<{ incorporation_date: string | null }>('SELECT incorporation_date FROM clients WHERE id = ?', [clientId]);
  let inc20a: TaskRow | undefined; let auditor: (TaskRow & { type_name: string }) | undefined;
  for (const t of done) {
    const flags: string[] = JSON.parse(t.client_flags || '[]');
    if (flags.includes('inc20a')) inc20a = t;
    if (flags.includes('auditor')) auditor = t; // latest appointment wins
  }
  let from: string | null = null, to: string | null = null;
  if (auditor) {
    from = auditor.auditor_period_from || (/AGM/i.test(auditor.type_name) ? auditor.completed_at : client?.incorporation_date || auditor.completed_at);
    if (auditor.auditor_period_to) to = auditor.auditor_period_to;
    else if (/AGM/i.test(auditor.type_name) && from) {
      // ADT-1 at AGM: appointment for 5 consecutive years (s.139)
      const d = new Date(from); d.setFullYear(d.getFullYear() + 5); to = d.toISOString().slice(0, 10);
    } else to = null; // first auditor: till conclusion of first AGM
  }
  run(`UPDATE clients SET inc20a_filed = ?, inc20a_filed_date = ?, auditor_by_earendil = ?, auditor_period_from = ?, auditor_period_to = ?,
       updated_at = datetime('now') WHERE id = ?`,
    [inc20a ? 1 : 0, inc20a?.completed_at ?? null, auditor ? 1 : 0, from, to, clientId]);
}

/** Rule: Any task completed → service appears in "Services handled by Earendil" (derived, never stored). */
export function servicesHandled(clientId: number) {
  return all<{ service: string; count: number; last: string }>(
    `SELECT nature_of_work AS service, COUNT(*) AS count, MAX(completed_at) AS last FROM tasks
     WHERE client_id = ? AND status = 'Completed' GROUP BY nature_of_work ORDER BY last DESC`, [clientId]);
}

export function upsertCompliance(clientId: number, fy: string, item: string, value: string | null, source: string,
  userId: number | null, taskId: number | null = null, extra?: string) {
  run(`INSERT INTO compliance (client_id, fy, item, value, extra, source, task_id, updated_by) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(client_id, fy, item) DO UPDATE SET value = excluded.value, extra = COALESCE(excluded.extra, compliance.extra),
         source = excluded.source, task_id = excluded.task_id, updated_by = excluded.updated_by, updated_at = datetime('now')`,
    [clientId, fy, item, value, extra ?? null, source, taskId, userId]);
}

// ---------- compliance tracker derivation (7.4) ----------
const ONE_TIME = ['adt1', 'inc20a']; // post-incorporation items: once filed, carried into later FYs
const itemDef = Object.fromEntries(COMPLIANCE_ITEMS.map((i) => [i.key, i]));

export interface ComplianceCell { value: string | null; source: string; extra?: string | null; na?: boolean; updated_at?: string | null; task_id?: number | null }

/** Annual fee from workflow payment status of the FY's annual-compliance task(s). */
function annualFeeFromTasks(clientId: number, fy: string): string | null {
  const ts = all<{ status: string; payment_status: string | null; advance_paid: number }>(
    `SELECT t.status, t.payment_status, t.advance_paid FROM tasks t LEFT JOIN task_types tt ON tt.id = t.task_type_id
     WHERE t.client_id = ? AND t.period_fy = ? AND tt.category = 'Annual compliance'`, [clientId, fy]);
  if (!ts.length) return null;
  if (ts.every((t) => t.payment_status === 'Payment done')) return 'Full payment done';
  if (ts.some((t) => t.payment_status === 'Payment done' || t.advance_paid)) return 'Partial payment done';
  return 'No payment';
}

export function complianceRow(client: any, fy: string, stored: Map<string, any>, prior: Map<string, any>): Record<string, ComplianceCell> {
  const row: Record<string, ComplianceCell> = {};
  const stage = clientStage(client.incorporation_date, fy, client.status === 'Left');
  for (const item of COMPLIANCE_ITEMS) {
    if (!itemApplies(item, client.entity_type)) { row[item.key] = { value: null, source: 'na', na: true }; continue; }
    const s = stored.get(item.key);
    if (item.key === 'kyc') { row.kyc = { value: client.kyc_status || 'Pending', source: 'master' }; continue; }
    if (item.key === 'annual_fee') {
      const auto = annualFeeFromTasks(client.id, fy);
      row.annual_fee = auto ? { value: auto, source: 'auto' } : { value: s?.value ?? null, source: s?.source ?? 'manual', updated_at: s?.updated_at };
      continue;
    }
    if (s && s.value != null) { row[item.key] = { value: s.value, source: s.source, extra: s.extra, updated_at: s.updated_at, task_id: s.task_id }; continue; }
    if (ONE_TIME.includes(item.key) && prior.get(item.key)) {
      row[item.key] = { value: prior.get(item.key).value, source: 'carried', extra: prior.get(item.key).extra };
      continue;
    }
    row[item.key] = { value: null, source: s?.source ?? 'manual', extra: s?.extra };
  }
  return row;
}

export function priorStatuses(clientId: number, fy: string, entityType: string) {
  // "Previous year" group: derived from last FY's record when present (carry-forward), else stored/imported value.
  const p = prevFy(fy);
  const rows = all<{ item: string; value: string }>('SELECT item, value FROM compliance WHERE client_id = ? AND fy = ?', [clientId, p]);
  if (!rows.length) return null;
  const m = new Map(rows.map((r) => [r.item, r.value]));
  const done = (k: string) => itemDef[k].done.includes(m.get(k) || '');
  const roc = isCompany(entityType) || isLLP(entityType) ? (done('aoc4') && done('mgt7a') ? 'Filed' : 'Not filed') : null;
  const itr = done('itr') ? 'Filed' : 'Not filed';
  return { prev_roc: roc, prev_itr: itr };
}

export function computeOverall(client: any, row: Record<string, ComplianceCell>, fy: string): string | null {
  const stage = clientStage(client.incorporation_date, fy, client.status === 'Left');
  if (stage === 'Client left' || stage === 'Incorporated after FY') return null;
  const ok = (k: string) => !!row[k] && (row[k].na || itemDef[k].done.includes(row[k].value || ''));
  const roc: string[] = [];
  if (isCompany(client.entity_type)) {
    roc.push('aoc4', 'mgt7a');
    if (['1st year', '15 month'].includes(stage)) roc.push('adt1', 'inc20a');
  } else if (isLLP(client.entity_type)) roc.push('aoc4', 'mgt7a');
  const fsOk = ok('fs_status');
  if (fsOk && roc.every(ok) && ok('itr')) return 'Completed';
  if (fsOk && roc.every(ok)) return 'ITR only pending';
  if (fsOk || (row.fs_status?.value === 'Signed by client')) return 'Ready to file';
  return 'Pending';
}

/** Rule: filing task completed → client's overall status. Stored for fast counts & filters. */
export function recomputeOverall(clientId: number, fy: string) {
  const client = get('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) return;
  const stored = new Map(all('SELECT * FROM compliance WHERE client_id = ? AND fy = ?', [clientId, fy]).map((r: any) => [r.item, r]));
  const prior = new Map(all(`SELECT * FROM compliance WHERE client_id = ? AND fy < ? AND item IN ('adt1','inc20a') AND value IS NOT NULL ORDER BY fy`, [clientId, fy]).map((r: any) => [r.item, r]));
  const row = complianceRow(client, fy, stored, prior);
  const overall = computeOverall(client, row, fy);
  upsertCompliance(clientId, fy, 'overall', overall, 'auto', null);
}

/** A completed task's filing details changed (period, value, SRN…): withdraw its old effects and apply again. */
export function reapplyTaskEffects(task: TaskRow, userId: number | null) {
  const oldFys = all<{ fy: string }>('SELECT DISTINCT fy FROM compliance WHERE task_id = ?', [task.id]);
  run(`UPDATE compliance SET value = NULL, task_id = NULL, updated_at = datetime('now') WHERE task_id = ? AND source = 'auto'`, [task.id]);
  run(`UPDATE gst_returns SET status = 'Not filed', task_id = NULL, updated_at = datetime('now') WHERE task_id = ?`, [task.id]);
  applyTaskEffects(task, userId);
  if (task.client_id) for (const r of oldFys) recomputeOverall(task.client_id, r.fy);
}
