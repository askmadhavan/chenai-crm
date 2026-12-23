// Billing: invoices, payment receipts, client ledger, ageing and billing settings.
import { Router } from 'express';
import { all, get, run } from '../db.ts';
import { assertClientVisible, bad, clientScope, notFound, paginate, requireAdmin, requireAuth, requirePerm } from '../http.ts';
import { audit } from '../services/security.ts';
import {
  ageing, applyPayment, billingSettings, cancelInvoice, clientLedger, createInvoice, invoiceDetail, recordPayment, saveBillingSettings,
  unbilledTasks, voidPayment, savePlan, runRecurring, PLAN_FREQUENCIES,
} from '../services/billing.ts';
import { renderInvoiceHtml } from '../services/invoice-html.ts';
import { renderInvoicePdf } from '../services/invoice-pdf.ts';
import { emailInvoice } from '../services/invoice-mail.ts';
import { cancelPaymentLink, ensurePaymentLink, razorpayPublic, saveRazorpay } from '../services/razorpay.ts';
import { today } from '../services/periods.ts';
import { GST_RATES, GST_STATES, INVOICE_STATUSES, PAYMENT_MODES } from '../constants.ts';

export const billing = Router();
billing.use(requireAuth, requirePerm('billing'));

billing.get('/meta', (_req, res) => {
  const s = billingSettings();
  res.json({ online_payments: razorpayPublic().configured, settings: { gst_registered: s.gst_registered, state_code: s.state_code, default_sac: s.default_sac, default_gst_rate: s.default_gst_rate,
    payment_terms_days: s.payment_terms_days, configured: !!(s.address && (!s.gst_registered || s.gstin)) },
    states: GST_STATES, modes: PAYMENT_MODES, gstRates: GST_RATES, statuses: INVOICE_STATUSES });
});

billing.get('/settings', requireAdmin, (_req, res) => res.json(billingSettings()));
billing.put('/settings', requireAdmin, (req, res) => {
  const s = saveBillingSettings(req.body || {});
  audit(req.user!.id, 'settings.billing', 'settings', null, Object.keys(req.body || {}), req.ip);
  res.json(s);
});

// ---------- summary ----------
billing.get('/summary', (req, res) => {
  const cs = clientScope(req);
  const t = today();
  const month = t.slice(0, 7);
  const r = get(`SELECT
      COALESCE(SUM(CASE WHEN i.status IN ('Issued','Partially paid') THEN i.total - i.amount_paid END), 0) AS outstanding,
      COALESCE(SUM(CASE WHEN i.status IN ('Issued','Partially paid') AND i.due_date < ? THEN i.total - i.amount_paid END), 0) AS overdue,
      COALESCE(SUM(CASE WHEN i.status IN ('Issued','Partially paid') AND i.due_date < ? THEN 1 END), 0) AS overdue_count,
      COALESCE(SUM(CASE WHEN i.status != 'Cancelled' AND substr(i.invoice_date, 1, 7) = ? THEN i.total END), 0) AS invoiced_month
    FROM invoices i JOIN clients c ON c.id = i.client_id WHERE ${cs.sql}`, [t, t, month, ...cs.params]);
  const received = get(`SELECT COALESCE(SUM(p.amount), 0) AS v FROM payments p JOIN clients c ON c.id = p.client_id
    WHERE p.voided = 0 AND substr(p.paid_on, 1, 7) = ? AND ${cs.sql}`, [month, ...cs.params]);
  const visible = new Set(all(`SELECT c.id FROM clients c WHERE ${cs.sql}`, cs.params).map((x) => x.id));
  const ub = unbilledTasks().filter((x: any) => visible.has(x.client_id));
  res.json({ ...r, received_month: received.v, unbilled_count: ub.length, unbilled_value: ub.reduce((s: number, x: any) => s + (x.fee_amount || 0), 0) });
});

// ---------- unbilled work ----------
billing.get('/unbilled', (req, res) => {
  const clientId = req.query.client_id ? Number(req.query.client_id) : undefined;
  if (clientId) assertClientVisible(req, clientId);
  const cs = clientScope(req);
  const visible = new Set(all(`SELECT c.id FROM clients c WHERE ${cs.sql}`, cs.params).map((x) => x.id));
  res.json({ rows: unbilledTasks(clientId, !!clientId || req.query.all === '1').filter((x: any) => visible.has(x.client_id)) });
});

// ---------- invoices ----------
billing.get('/invoices', (req, res) => {
  const cs = clientScope(req);
  const q = req.query as Record<string, string>;
  const where = [cs.sql]; const p: unknown[] = [...cs.params];
  if (q.status === 'open') where.push(`i.status IN ('Issued','Partially paid')`);
  else if (q.status === 'overdue') { where.push(`i.status IN ('Issued','Partially paid') AND i.due_date < ?`); p.push(today()); }
  else if (q.status) { where.push('i.status = ?'); p.push(q.status); }
  if (q.client_id) { where.push('i.client_id = ?'); p.push(Number(q.client_id)); }
  if (q.from) { where.push('i.invoice_date >= ?'); p.push(q.from); }
  if (q.to) { where.push('i.invoice_date <= ?'); p.push(q.to); }
  if (q.q) { const like = `%${q.q}%`; where.push('(i.invoice_no LIKE ? OR c.name LIKE ? OR c.lead_code LIKE ?)'); p.push(like, like, like); }
  const pg = paginate(req, 500);
  const base = `FROM invoices i JOIN clients c ON c.id = i.client_id WHERE ${where.join(' AND ')}`;
  const summary = get(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN i.status != 'Cancelled' THEN i.total END), 0) AS amount,
      COALESCE(SUM(CASE WHEN i.status IN ('Issued','Partially paid') THEN i.total - i.amount_paid END), 0) AS balance ${base}`, p);
  const rows = all(`SELECT i.*, c.name AS client_name, c.lead_code,
      CASE WHEN i.status IN ('Issued','Partially paid') THEN round(i.total - i.amount_paid, 2) ELSE 0 END AS balance
    ${base} ORDER BY i.invoice_date DESC, i.id DESC LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  res.json({ rows, summary, total: summary.total, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(summary.total / pg.limit)) });
});

function visibleInvoice(req: any, id: number) {
  const inv = get('SELECT client_id FROM invoices WHERE id = ?', [id]);
  if (!inv) throw notFound('Invoice');
  assertClientVisible(req, inv.client_id);
  return invoiceDetail(id);
}

billing.post('/invoices', (req, res) => {
  const clientId = Number(req.body?.client_id);
  if (!clientId) throw bad('Select a client');
  assertClientVisible(req, clientId);
  const id = createInvoice(req.body || {}, req.user!.id);
  const d = invoiceDetail(id);
  audit(req.user!.id, 'invoice.create', 'invoice', id, { invoice_no: d.invoice.invoice_no, total: d.invoice.total }, req.ip);
  res.status(201).json(d);
});

billing.get('/invoices/:id', (req, res) => res.json(visibleInvoice(req, Number(req.params.id))));

billing.get('/invoices/:id/print', async (req, res) => {
  const d = visibleInvoice(req, Number(req.params.id));
  res.type('html').send(await renderInvoiceHtml(d));
});

billing.post('/invoices/:id/cancel', async (req, res) => {
  const id = Number(req.params.id);
  const d = visibleInvoice(req, id);
  cancelInvoice(id, String(req.body?.reason || ''), req.user!.id);
  await cancelPaymentLink(id).catch(() => null);
  audit(req.user!.id, 'invoice.cancel', 'invoice', id, { invoice_no: d.invoice.invoice_no, reason: req.body?.reason }, req.ip);
  res.json(invoiceDetail(id));
});

billing.post('/invoices/:id/email', async (req, res) => {
  const id = Number(req.params.id);
  visibleInvoice(req, id);
  const r = await emailInvoice(id, { to: req.body?.to, subject: req.body?.subject, userId: req.user!.id });
  audit(req.user!.id, 'invoice.email', 'invoice', id, { to: r.to, status: r.status }, req.ip);
  res.json(r);
});

billing.get('/invoices/:id/pdf', async (req, res) => {
  const d = visibleInvoice(req, Number(req.params.id));
  const pdf = await renderInvoicePdf(d);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${d.invoice.invoice_no.replace(/\//g, '-')}.pdf"`);
  res.send(pdf);
});

// ---------- online payments (Razorpay) ----------
billing.get('/razorpay', requireAdmin, (_req, res) => res.json(razorpayPublic()));
billing.put('/razorpay', requireAdmin, (req, res) => {
  const r = saveRazorpay(req.body || {});
  audit(req.user!.id, 'settings.razorpay', 'settings', null, { enabled: r.enabled, key_id: r.key_id }, req.ip);
  res.json(r);
});
billing.post('/invoices/:id/payment-link', async (req, res) => {
  const id = Number(req.params.id);
  visibleInvoice(req, id);
  const link = await ensurePaymentLink(id);
  audit(req.user!.id, 'invoice.payment_link', 'invoice', id, { link: link.id }, req.ip);
  res.json(link);
});

// ---------- recurring retainer plans ----------
const PLAN_SELECT = `SELECT p.*, c.name AS client_name, c.lead_code, i.invoice_no AS last_invoice_no FROM billing_plans p
  JOIN clients c ON c.id = p.client_id LEFT JOIN invoices i ON i.id = p.last_invoice_id`;
billing.get('/plans', (req, res) => {
  const cs = clientScope(req);
  const where = [cs.sql]; const p: unknown[] = [...cs.params];
  if (req.query.client_id) { where.push('p.client_id = ?'); p.push(Number(req.query.client_id)); }
  res.json({ rows: all(`${PLAN_SELECT} WHERE ${where.join(' AND ')} ORDER BY p.active DESC, p.next_date`, p), frequencies: Object.keys(PLAN_FREQUENCIES) });
});
billing.post('/plans', (req, res) => {
  assertClientVisible(req, Number(req.body?.client_id));
  const id = savePlan(req.body || {}, req.user!.id);
  audit(req.user!.id, 'plan.create', 'billing_plan', id, req.body, req.ip);
  res.status(201).json({ plan: get(`${PLAN_SELECT} WHERE p.id = ?`, [id]) });
});
billing.patch('/plans/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = get('SELECT client_id FROM billing_plans WHERE id = ?', [id]);
  if (!cur) throw notFound('Retainer plan');
  assertClientVisible(req, cur.client_id);
  savePlan(req.body || {}, req.user!.id, id);
  audit(req.user!.id, 'plan.update', 'billing_plan', id, req.body, req.ip);
  res.json({ plan: get(`${PLAN_SELECT} WHERE p.id = ?`, [id]) });
});
billing.post('/plans/run', async (req, res) => {
  const r = runRecurring(today(), req.user!.id);
  for (const c of r.created) if (c.auto_email) await emailInvoice(c.invoice_id, { userId: req.user!.id }).catch(() => null);
  audit(req.user!.id, 'plan.run', 'billing_plan', null, { created: r.created.length, errors: r.errors.length }, req.ip);
  res.json(r);
});

// ---------- payments ----------
billing.get('/payments', (req, res) => {
  const cs = clientScope(req);
  const q = req.query as Record<string, string>;
  const where = [cs.sql]; const p: unknown[] = [...cs.params];
  if (q.client_id) { where.push('p.client_id = ?'); p.push(Number(q.client_id)); }
  if (q.from) { where.push('p.paid_on >= ?'); p.push(q.from); }
  if (q.to) { where.push('p.paid_on <= ?'); p.push(q.to); }
  if (q.mode) { where.push('p.mode = ?'); p.push(q.mode); }
  if (q.q) { const like = `%${q.q}%`; where.push('(p.receipt_no LIKE ? OR p.reference LIKE ? OR c.name LIKE ? OR i.invoice_no LIKE ?)'); p.push(like, like, like, like); }
  const pg = paginate(req, 500);
  const base = `FROM payments p JOIN clients c ON c.id = p.client_id LEFT JOIN invoices i ON i.id = p.invoice_id WHERE ${where.join(' AND ')}`;
  const summary = get(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN p.voided = 0 THEN p.amount END), 0) AS amount ${base}`, p);
  const rows = all(`SELECT p.*, c.name AS client_name, c.lead_code, i.invoice_no, u.name AS created_by_name
    ${base.replace('WHERE', 'LEFT JOIN users u ON u.id = p.created_by WHERE')} ORDER BY p.paid_on DESC, p.id DESC LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  res.json({ rows, summary, total: summary.total, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(summary.total / pg.limit)) });
});

billing.post('/payments', (req, res) => {
  const b = req.body || {};
  if (b.invoice_id) { const inv = get('SELECT client_id FROM invoices WHERE id = ?', [Number(b.invoice_id)]); if (!inv) throw notFound('Invoice'); assertClientVisible(req, inv.client_id); }
  else if (b.client_id) assertClientVisible(req, Number(b.client_id));
  const id = recordPayment(b, req.user!.id);
  const pay = get('SELECT * FROM payments WHERE id = ?', [id]);
  audit(req.user!.id, 'payment.record', 'payment', id, { receipt_no: pay.receipt_no, amount: pay.amount, invoice_id: pay.invoice_id }, req.ip);
  res.status(201).json({ payment: pay });
});

function visiblePayment(req: any, id: number) {
  const p = get('SELECT * FROM payments WHERE id = ?', [id]);
  if (!p) throw notFound('Payment');
  assertClientVisible(req, p.client_id);
  return p;
}
billing.post('/payments/:id/void', (req, res) => {
  const id = Number(req.params.id);
  visiblePayment(req, id);
  const p = voidPayment(id, String(req.body?.reason || ''), req.user!.id);
  audit(req.user!.id, 'payment.void', 'payment', id, { receipt_no: p.receipt_no, amount: p.amount, reason: req.body?.reason }, req.ip);
  res.json({ ok: true });
});
billing.post('/payments/:id/apply', (req, res) => {
  const id = Number(req.params.id);
  visiblePayment(req, id);
  applyPayment(id, Number(req.body?.invoice_id), req.user!.id);
  audit(req.user!.id, 'payment.apply', 'payment', id, { invoice_id: req.body?.invoice_id }, req.ip);
  res.json({ ok: true });
});

// ---------- ledger & ageing ----------
billing.get('/clients/:id/ledger', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  res.json(clientLedger(id));
});
billing.get('/ageing', (req, res) => res.json(ageing(clientScope(req))));
