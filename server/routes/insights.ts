// Insights: one read-only snapshot of the whole firm (clients, leads, work, money, GST, annual compliance)
// so the home dashboard can be understood at a glance. Every query respects the caller's row-level scope.
import { Router } from 'express';
import { all, get } from '../db.ts';
import { can, clientScope, leadScope, requireAuth, taskScope } from '../http.ts';
import { fyOfMonth, today } from '../services/periods.ts';
import { buildCompliance, buildGst } from './dashboards.ts';

export const insights = Router();

const n = (v: unknown) => Number(v) || 0;

insights.get('/insights', requireAuth, (req, res) => {
  const t = today();
  const ts = taskScope(req), cs = clientScope(req), ls = leadScope(req);
  const viewAll = can(req.user, 'view_all');
  const billing = can(req.user, 'billing');

  // ---- clients ----
  const cl = get(`SELECT SUM(c.status = 'Active') AS active, SUM(c.status = 'Left') AS left_count,
      SUM(c.status = 'Active' AND c.gst_registered = 1) AS gst, SUM(c.status = 'Active' AND COALESCE(c.kyc_status, 'Pending') != 'Completed') AS kyc_pending,
      SUM(c.status = 'Active' AND c.created_at >= date(?, '-30 days')) AS new30
    FROM clients c WHERE ${cs.sql}`, [t, ...cs.params]);
  const entityMix = all(`SELECT c.entity_type AS label, COUNT(*) AS value FROM clients c WHERE c.status = 'Active' AND ${cs.sql}
    GROUP BY c.entity_type ORDER BY value DESC`, cs.params);

  // ---- leads ----
  const ld = get(`SELECT COUNT(*) AS total, SUM(l.status = 'New') AS new, SUM(l.status = 'Assigned') AS assigned,
      SUM(l.status = 'Converted') AS converted, SUM(l.status = 'Dropped') AS dropped,
      SUM(l.created_at >= datetime('now', '-30 days')) AS last30
    FROM leads l WHERE ${ls.sql}`, ls.params);
  const leadSources = all(`SELECT l.source AS label, COUNT(*) AS value FROM leads l WHERE ${ls.sql} GROUP BY l.source ORDER BY value DESC`, ls.params);

  // ---- work ----
  const tk = get(`SELECT SUM(t.status != 'Completed') AS open, SUM(t.status != 'Completed' AND t.due_date < ?) AS overdue,
      SUM(t.status != 'Completed' AND t.due_date BETWEEN ? AND date(?, '+7 days')) AS due_week,
      SUM(t.status = 'Completed' AND t.completed_at >= date(?, '-30 days')) AS done30,
      ROUND(100.0 * SUM(t.status = 'Completed' AND (t.due_date IS NULL OR substr(t.completed_at, 1, 10) <= t.due_date)) / NULLIF(SUM(t.status = 'Completed'), 0)) AS on_time
    FROM tasks t WHERE ${ts.sql}`, [t, t, t, t, ...ts.params]);
  const openByStatus = all(`SELECT t.status AS label, COUNT(*) AS value, SUM(t.due_date < ?) AS overdue FROM tasks t
    WHERE t.status != 'Completed' AND ${ts.sql} GROUP BY t.status ORDER BY value DESC`, [t, ...ts.params]);
  const workload = viewAll ? all(`SELECT u.id, u.name, SUM(t.status != 'Completed') AS open, SUM(t.status != 'Completed' AND t.due_date < ?) AS overdue
    FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id WHERE u.active = 1 GROUP BY u.id HAVING open > 0 ORDER BY open DESC LIMIT 8`, [t]) : [];

  // ---- money: completed work moving from "done" to "paid" ----
  const amt = `COALESCE(t.invoice_amount, t.fee_amount, 0)`;
  const mf = get(`SELECT
      SUM(CASE WHEN t.payment_status = 'Invoice not shared' THEN ${amt} ELSE 0 END) AS not_invoiced,
      SUM(t.payment_status = 'Invoice not shared') AS not_invoiced_n,
      SUM(CASE WHEN t.payment_status = 'Invoice shared – payment pending' THEN ${amt} ELSE 0 END) AS pending,
      SUM(t.payment_status = 'Invoice shared – payment pending') AS pending_n,
      SUM(CASE WHEN t.payment_status = 'Payment done' THEN ${amt} ELSE 0 END) AS paid,
      SUM(t.payment_status = 'Payment done') AS paid_n
    FROM tasks t WHERE t.status = 'Completed' AND ${ts.sql}`, ts.params);
  let receivables: null | { total: number; buckets: { label: string; value: number }[] } = null;
  if (billing) {
    const rows = all(`SELECT i.total - i.amount_paid AS due, julianday(?) - julianday(COALESCE(i.due_date, i.invoice_date)) AS age
      FROM invoices i JOIN clients c ON c.id = i.client_id WHERE i.status IN ('Issued', 'Partially paid') AND ${cs.sql}`, [t, ...cs.params]);
    const b = [0, 0, 0, 0];
    for (const r of rows) { const a = n(r.age); b[a <= 30 ? 0 : a <= 60 ? 1 : a <= 90 ? 2 : 3] += n(r.due); }
    receivables = { total: b.reduce((s, v) => s + v, 0), buckets: ['0–30 days', '31–60 days', '61–90 days', '90+ days'].map((label, i) => ({ label, value: Math.round(b[i]) })) };
  }

  // ---- GST: month-wise filing (same counting as the GST grid). Returns for the running month are not due yet,
  // so the series ends at last month; in April that means looking back at the previous financial year.
  const curMonth = t.slice(0, 7);
  const [cy, cm] = curMonth.split('-').map(Number);
  const prevMonth = cm === 1 ? `${cy - 1}-12` : `${cy}-${String(cm - 1).padStart(2, '0')}`;
  const gstData = buildGst({ user: req.user, query: { fy: fyOfMonth(prevMonth) } });
  const gst = gstData.months.filter((m) => m <= prevMonth && gstData.counts[m]).map((m) => ({
    month: m, filed: n(gstData.counts[m].Filed), tax_pending: n(gstData.counts[m]['Tax payment pending']), not_filed: n(gstData.counts[m]['Not filed']),
  }));

  // ---- annual compliance (current tracker year) ----
  const comp = buildCompliance({ user: req.user, query: {} });
  const ov = comp.summary.overall || {};
  const compliance = {
    fy: comp.fy, total: comp.rows.length,
    completed: n(ov['Completed']), ready: n(ov['Ready to file']), itr_only: n(ov['ITR only pending']),
    pending: n(ov['Pending']) + n(ov['(blank)']),
    fee_unpaid: n(comp.summary.annual_fee?.['No payment']) + n(comp.summary.annual_fee?.['Quotation not raised']),
    // filings still open per item (only items with a defined "done" state), largest backlog first
    items: comp.items.filter((it) => it.done.length).map((it) => {
      const m = comp.summary[it.key] || {};
      const applicable = Object.values(m).reduce((a, b) => a + n(b), 0);
      const done = it.done.reduce((a, v) => a + n(m[v]), 0);
      return { key: it.key, label: it.label, open: applicable - done, applicable };
    }).filter((x) => x.open > 0).sort((a, b) => b.open - a.open).slice(0, 5),
  };

  const regs = get(`SELECT SUM(overall != 'Completed') AS open FROM registrations`);

  // ---- what needs attention, most urgent first ----
  const lastGst = gst.length ? gst[gst.length - 1] : null;
  const attention = [
    { key: 'overdue', tone: 'bad', count: n(tk.overdue), label: 'tasks are past their due date', to: '/tasks?overdue=1' },
    { key: 'collect', tone: 'warn', count: n(mf.pending_n), amount: n(mf.pending), label: 'invoices shared, payment not received', to: '/tasks?payment_status=Invoice+shared+%E2%80%93+payment+pending' },
    { key: 'gst', tone: 'bad', count: lastGst ? lastGst.not_filed + lastGst.tax_pending : 0, month: lastGst?.month, label: 'GST returns not complete for', to: '/gst' },
    { key: 'docs', tone: 'warn', count: openByStatus.find((s) => s.label === 'Docs not received')?.value ?? 0, label: 'tasks waiting on client documents', to: '/tasks?status=Docs+not+received' },
    { key: 'leads', tone: 'info', count: n(ld.new), label: 'new leads not yet assigned', to: '/leads?status=New' },
    { key: 'invoice', tone: 'info', count: n(mf.not_invoiced_n), amount: n(mf.not_invoiced), label: 'finished tasks not yet invoiced', to: '/tasks?payment_status=Invoice+not+shared' },
    { key: 'kyc', tone: 'neutral', count: n(cl.kyc_pending), label: 'active clients with KYC incomplete', to: '/clients' },
  ].filter((a) => a.count > 0);

  res.json({
    today: t, billing,
    clients: { active: n(cl.active), left: n(cl.left_count), gst: n(cl.gst), kyc_pending: n(cl.kyc_pending), new30: n(cl.new30), mix: entityMix },
    leads: { total: n(ld.total), new: n(ld.new), assigned: n(ld.assigned), converted: n(ld.converted), dropped: n(ld.dropped), last30: n(ld.last30), sources: leadSources },
    tasks: { open: n(tk.open), overdue: n(tk.overdue), due_week: n(tk.due_week), done30: n(tk.done30), on_time: tk.on_time == null ? null : n(tk.on_time), by_status: openByStatus, workload },
    money: { not_invoiced: n(mf.not_invoiced), not_invoiced_n: n(mf.not_invoiced_n), pending: n(mf.pending), pending_n: n(mf.pending_n), paid: n(mf.paid), paid_n: n(mf.paid_n), receivables },
    gst: { fy: gstData.fy, months: gst },
    compliance,
    registrations_open: n(regs?.open),
    attention,
  });
});
