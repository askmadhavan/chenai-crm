// Report builder: pick a dataset, up to two group-by dimensions, measures and a date range.
// Only whitelisted SQL expressions are ever used; user input selects among them.
import type { Request } from 'express';
import { all } from '../db.ts';
import { bad, can, clientScope, forbidden, leadScope, taskScope, type SessionUser } from '../http.ts';

interface Dim { label: string; sql: string }
interface Measure { label: string; sql: string; money?: boolean; pct?: boolean }
interface Dataset {
  label: string; from: string; date: string; dateLabel: string; perm?: 'billing';
  scope: (req: Request) => { sql: string; params: unknown[] };
  dims: Record<string, Dim>; measures: Record<string, Measure>;
  filters?: Record<string, { label: string; sql: string; values?: string[] }>;
}

const month = (col: string) => `substr(${col}, 1, 7)`;
const fyExpr = (col: string) => `(CASE WHEN CAST(substr(${col},6,2) AS INTEGER) >= 4 THEN substr(${col},1,4) || '-' || printf('%02d', (CAST(substr(${col},1,4) AS INTEGER) + 1) % 100)
  ELSE printf('%04d', CAST(substr(${col},1,4) AS INTEGER) - 1) || '-' || substr(${col},3,2) END)`;

export const DATASETS: Record<string, Dataset> = {
  revenue: {
    label: 'Revenue (invoice lines)', perm: 'billing', date: 'i.invoice_date', dateLabel: 'Invoice date',
    from: `invoice_lines il JOIN invoices i ON i.id = il.invoice_id AND i.status != 'Cancelled' JOIN clients c ON c.id = i.client_id
      LEFT JOIN tasks t ON t.id = il.task_id LEFT JOIN task_types tt ON tt.id = t.task_type_id LEFT JOIN users u ON u.id = t.assignee_id`,
    scope: (req) => clientScope(req),
    dims: {
      month: { label: 'Month', sql: month('i.invoice_date') }, fy: { label: 'Financial year', sql: fyExpr('i.invoice_date') },
      client: { label: 'Client', sql: 'c.name' }, entity_type: { label: 'Entity type', sql: 'c.entity_type' },
      service: { label: 'Nature of work', sql: `COALESCE(t.nature_of_work, 'Other / retainer')` },
      category: { label: 'Service category', sql: `COALESCE(tt.category, 'Other / retainer')` },
      staff: { label: 'Staff (task assignee)', sql: `COALESCE(u.name, 'Unassigned')` }, status: { label: 'Invoice status', sql: 'i.status' },
    },
    measures: {
      taxable: { label: 'Taxable value', sql: 'SUM(il.amount)', money: true }, tax: { label: 'GST', sql: 'SUM(il.tax)', money: true },
      total: { label: 'Billed (incl. GST)', sql: 'SUM(il.amount + il.tax)', money: true }, invoices: { label: 'Invoices', sql: 'COUNT(DISTINCT i.id)' },
      lines: { label: 'Lines', sql: 'COUNT(*)' },
    },
  },
  collections: {
    label: 'Collections (payments received)', perm: 'billing', date: 'p.paid_on', dateLabel: 'Received on',
    from: `payments p JOIN clients c ON c.id = p.client_id`,
    scope: (req) => { const s = clientScope(req); return { sql: `p.voided = 0 AND ${s.sql}`, params: s.params }; },
    dims: {
      month: { label: 'Month', sql: month('p.paid_on') }, fy: { label: 'Financial year', sql: fyExpr('p.paid_on') },
      client: { label: 'Client', sql: 'c.name' }, mode: { label: 'Payment mode', sql: 'p.mode' },
      applied: { label: 'Applied', sql: `CASE WHEN p.invoice_id IS NULL THEN 'On account' ELSE 'Against invoice' END` },
    },
    measures: { amount: { label: 'Amount received', sql: 'SUM(p.amount)', money: true }, receipts: { label: 'Receipts', sql: 'COUNT(*)' } },
  },
  tasks: {
    label: 'Tasks', date: 'date(t.created_at)', dateLabel: 'Created on',
    from: `tasks t LEFT JOIN task_types tt ON tt.id = t.task_type_id LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN clients c ON c.id = t.client_id`,
    scope: (req) => taskScope(req),
    dims: {
      month: { label: 'Month created', sql: month('t.created_at') }, completed_month: { label: 'Month completed', sql: `COALESCE(${month('t.completed_at')}, 'Not completed')` },
      staff: { label: 'Assignee', sql: `COALESCE(u.name, 'Unassigned')` }, service: { label: 'Nature of work', sql: 't.nature_of_work' },
      category: { label: 'Service category', sql: `COALESCE(tt.category, 'Other')` }, status: { label: 'Status', sql: 't.status' },
      payment: { label: 'Payment status', sql: `COALESCE(t.payment_status, '—')` }, client: { label: 'Client', sql: `COALESCE(c.name, 'Lead / no client')` },
    },
    measures: {
      tasks: { label: 'Tasks', sql: 'COUNT(*)' }, completed: { label: 'Completed', sql: `SUM(t.status = 'Completed')` },
      open: { label: 'Open', sql: `SUM(t.status != 'Completed')` },
      overdue: { label: 'Overdue now', sql: `SUM(t.status != 'Completed' AND t.due_date < date('now'))` },
      on_time: { label: 'Completed on time %', sql: `ROUND(100.0 * SUM(t.status = 'Completed' AND (t.due_date IS NULL OR t.completed_at <= t.due_date)) / NULLIF(SUM(t.status = 'Completed'), 0), 1)`, pct: true },
      avg_days: { label: 'Avg days to complete', sql: `ROUND(AVG(CASE WHEN t.completed_at IS NOT NULL THEN julianday(t.completed_at) - julianday(date(t.created_at)) END), 1)` },
      fees: { label: 'Fees on tasks', sql: 'SUM(COALESCE(t.fee_amount, 0))', money: true },
    },
  },
  time: {
    label: 'Time logged', date: 'e.work_date', dateLabel: 'Work date',
    from: `time_entries e JOIN tasks t ON t.id = e.task_id JOIN users u ON u.id = e.user_id LEFT JOIN clients c ON c.id = t.client_id
      LEFT JOIN task_types tt ON tt.id = t.task_type_id`,
    scope: (req) => { if (can(req.user, 'view_all')) return { sql: '1=1', params: [] }; return { sql: 'e.user_id = ?', params: [req.user!.id] }; },
    dims: {
      staff: { label: 'Staff', sql: 'u.name' }, client: { label: 'Client', sql: `COALESCE(c.name, 'Lead / no client')` },
      service: { label: 'Nature of work', sql: 't.nature_of_work' }, category: { label: 'Service category', sql: `COALESCE(tt.category, 'Other')` },
      month: { label: 'Month', sql: month('e.work_date') }, billable: { label: 'Billable', sql: `CASE WHEN e.billable THEN 'Billable' ELSE 'Non-billable' END` },
    },
    measures: {
      hours: { label: 'Hours', sql: 'ROUND(SUM(e.minutes) / 60.0, 1)' },
      billable_hours: { label: 'Billable hours', sql: 'ROUND(SUM(CASE WHEN e.billable THEN e.minutes ELSE 0 END) / 60.0, 1)' },
      entries: { label: 'Entries', sql: 'COUNT(*)' }, tasks: { label: 'Tasks', sql: 'COUNT(DISTINCT e.task_id)' },
    },
  },
  leads: {
    label: 'Leads', date: 'date(l.created_at)', dateLabel: 'Captured on',
    from: `leads l LEFT JOIN users u ON u.id = l.assignee_id`,
    scope: (req) => leadScope(req),
    dims: {
      month: { label: 'Month', sql: month('l.created_at') }, source: { label: 'Source', sql: 'l.source' },
      referred_by: { label: 'Referred by', sql: `COALESCE(l.referred_by, '—')` }, status: { label: 'Status', sql: 'l.status' },
      staff: { label: 'Assignee', sql: `COALESCE(u.name, 'Unassigned')` },
    },
    measures: {
      leads: { label: 'Leads', sql: 'COUNT(*)' }, converted: { label: 'Converted', sql: `SUM(l.status = 'Converted')` },
      dropped: { label: 'Dropped', sql: `SUM(l.status = 'Dropped')` },
      conversion: { label: 'Conversion %', sql: `ROUND(100.0 * SUM(l.status = 'Converted') / COUNT(*), 1)`, pct: true },
    },
  },
};

export function datasetCatalog(user: SessionUser) {
  return Object.entries(DATASETS).filter(([, d]) => !d.perm || can(user, d.perm)).map(([key, d]) => ({
    key, label: d.label, dateLabel: d.dateLabel,
    dims: Object.entries(d.dims).map(([k, v]) => ({ key: k, label: v.label })),
    measures: Object.entries(d.measures).map(([k, v]) => ({ key: k, label: v.label, money: !!v.money, pct: !!v.pct })),
  }));
}

export interface ReportConfig { dataset: string; group_by: string[]; measures: string[]; from?: string; to?: string; sort?: string; limit?: number }

export function runReport(req: Request, cfg: ReportConfig) {
  const ds = DATASETS[cfg.dataset];
  if (!ds) throw bad('Unknown dataset');
  if (ds.perm && !can(req.user, ds.perm)) throw forbidden();
  const groups = (cfg.group_by || []).filter((g) => g in ds.dims).slice(0, 2);
  if (!groups.length) throw bad('Choose what to group by');
  const measures = (cfg.measures || []).filter((m) => m in ds.measures).slice(0, 6);
  if (!measures.length) throw bad('Choose at least one measure');
  const scope = ds.scope(req);
  const where = [scope.sql]; const params: unknown[] = [...scope.params];
  const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (isDate(cfg.from)) { where.push(`${ds.date} >= ?`); params.push(cfg.from); }
  if (isDate(cfg.to)) { where.push(`${ds.date} <= ?`); params.push(cfg.to); }
  const sel = [...groups.map((g, i) => `${ds.dims[g].sql} AS g${i}`), ...measures.map((m, i) => `${ds.measures[m].sql} AS m${i}`)];
  const order = cfg.sort === 'value' ? 'm0 DESC' : groups.map((_, i) => `g${i}`).join(', ');
  const limit = Math.min(1000, Math.max(1, Number(cfg.limit) || 500));
  const rows = all(`SELECT ${sel.join(', ')} FROM ${ds.from} WHERE ${where.join(' AND ')} GROUP BY ${groups.map((_, i) => `g${i}`).join(', ')}
    ORDER BY ${order} LIMIT ?`, [...params, limit]);
  const columns = [
    ...groups.map((g, i) => ({ key: `g${i}`, label: ds.dims[g].label, kind: 'dim' as const })),
    ...measures.map((m, i) => ({ key: `m${i}`, label: ds.measures[m].label, kind: 'measure' as const, money: !!ds.measures[m].money, pct: !!ds.measures[m].pct })),
  ];
  // totals only for additive measures
  const totals: Record<string, number | null> = {};
  measures.forEach((m, i) => {
    const additive = /^(ROUND\()?(SUM|COUNT)\(/.test(ds.measures[m].sql);
    totals[`m${i}`] = additive ? Math.round(rows.reduce((s, r) => s + (Number(r[`m${i}`]) || 0), 0) * 100) / 100 : null;
  });
  return { columns, rows, totals, dataset: ds.label };
}

/** HTML table for scheduled report emails. */
export function reportHtml(name: string, r: ReturnType<typeof runReport>, period: string) {
  const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const fmt = (c: any, v: unknown) => v == null ? '—' : c.money ? '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }) : c.pct ? `${v}%` : esc(v);
  const th = r.columns.map((c) => `<th style="text-align:${c.kind === 'measure' ? 'right' : 'left'};padding:6px 10px;border-bottom:1px solid #ddd;background:#fafafa">${esc(c.label)}</th>`).join('');
  const tr = r.rows.map((row) => `<tr>${r.columns.map((c) => `<td style="text-align:${c.kind === 'measure' ? 'right' : 'left'};padding:6px 10px;border-bottom:1px solid #eee">${fmt(c, row[c.key])}</td>`).join('')}</tr>`).join('');
  return `<div style="font:14px/1.5 Segoe UI,system-ui,sans-serif;color:#242424"><h2 style="font-size:18px;margin:0 0 4px">${esc(name)}</h2>
    <p style="color:#616161;margin:0 0 12px">${esc(r.dataset)} · ${esc(period)}</p><table style="border-collapse:collapse;font-size:13px">${th ? `<tr>${th}</tr>` : ''}${tr}</table></div>`;
}
