// Billing: GST tax invoices, payment receipts, client ledger and ageing.
// Invoices are the source of truth for money; each task's payment_status / invoice fields are kept in step so the
// existing task views, reminders and dashboards keep working.
import { emit, notify } from './events.ts';
import { all, get, getSetting, insert, nextSeq, run, setSetting, tx, update } from '../db.ts';
import { bad, notFound } from '../http.ts';
import { DEFAULT_SAC, GST_RATES, PAYMENT_MODES } from '../constants.ts';
import { fyOf, today } from './periods.ts';
import { logTask } from './automation.ts';

export interface BillingSettings {
  gst_registered: boolean;
  legal_name: string; gstin: string; pan: string; state_code: string; address: string; email: string; phone: string;
  bank_name: string; account_name: string; account_no: string; ifsc: string; upi_id: string;
  invoice_prefix: string; receipt_prefix: string; default_sac: string; default_gst_rate: number; payment_terms_days: number;
  footer_note: string;
}
export const DEFAULT_BILLING: BillingSettings = {
  gst_registered: true, legal_name: '', gstin: '', pan: '', state_code: '33', address: '', email: '', phone: '',
  bank_name: '', account_name: '', account_no: '', ifsc: '', upi_id: '',
  invoice_prefix: 'INV', receipt_prefix: 'RCPT', default_sac: DEFAULT_SAC, default_gst_rate: 18, payment_terms_days: 15,
  footer_note: 'This is a computer-generated invoice.',
};
export function billingSettings(): BillingSettings {
  const s = { ...DEFAULT_BILLING, ...getSetting<Partial<BillingSettings>>('billing', {}) };
  if (!s.legal_name) s.legal_name = getSetting('firm_name', 'Earendil');
  return s;
}
export function saveBillingSettings(b: any) {
  const cur = billingSettings();
  const s = (v: unknown, max: number, fallback: string) => (v === undefined ? fallback : String(v ?? '').trim().slice(0, max));
  const next: BillingSettings = {
    gst_registered: b.gst_registered === undefined ? cur.gst_registered : !!b.gst_registered,
    legal_name: s(b.legal_name, 160, cur.legal_name), gstin: s(b.gstin, 15, cur.gstin).toUpperCase(), pan: s(b.pan, 10, cur.pan).toUpperCase(),
    state_code: s(b.state_code, 2, cur.state_code), address: s(b.address, 500, cur.address), email: s(b.email, 120, cur.email),
    phone: s(b.phone, 30, cur.phone), bank_name: s(b.bank_name, 80, cur.bank_name), account_name: s(b.account_name, 120, cur.account_name),
    account_no: s(b.account_no, 30, cur.account_no), ifsc: s(b.ifsc, 11, cur.ifsc).toUpperCase(), upi_id: s(b.upi_id, 80, cur.upi_id),
    invoice_prefix: s(b.invoice_prefix, 6, cur.invoice_prefix).toUpperCase(), receipt_prefix: s(b.receipt_prefix, 6, cur.receipt_prefix).toUpperCase(),
    default_sac: s(b.default_sac, 8, cur.default_sac), default_gst_rate: b.default_gst_rate === undefined ? cur.default_gst_rate : Number(b.default_gst_rate),
    payment_terms_days: b.payment_terms_days === undefined ? cur.payment_terms_days : Math.max(0, Math.min(180, Math.trunc(Number(b.payment_terms_days) || 0))),
    footer_note: s(b.footer_note, 300, cur.footer_note),
  };
  if (!/^[A-Z]{1,6}$/.test(next.invoice_prefix)) throw bad('Invoice prefix must be 1–6 capital letters');
  if (!/^[A-Z]{1,6}$/.test(next.receipt_prefix)) throw bad('Receipt prefix must be 1–6 capital letters');
  if (!/^\d{2}$/.test(next.state_code)) throw bad('Select the state of the firm');
  if (next.gst_registered && next.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(next.gstin)) throw bad('Firm GSTIN must be 15 characters, e.g. 33ABCDE1234F1Z5');
  if (next.gst_registered && next.gstin && next.gstin.slice(0, 2) !== next.state_code) throw bad('The firm state must match the first two digits of the firm GSTIN');
  if (!(GST_RATES as readonly number[]).includes(next.default_gst_rate)) throw bad('Default GST rate must be 0, 5, 12, 18 or 28');
  if (next.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(next.ifsc)) throw bad('IFSC must look like HDFC0001234');
  setSetting('billing', next);
  return next;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const fyShort = (fy: string) => `${fy.slice(2, 4)}-${fy.slice(5, 7)}`;

/** GST rule 46: consecutive serial per FY, max 16 characters. e.g. INV/25-26/0001 */
function newInvoiceNo(invoiceDate: string, prefix: string) {
  const fy = fyOf(invoiceDate);
  return `${prefix}/${fyShort(fy)}/${String(nextSeq(`invoice:${fy}`)).padStart(4, '0')}`;
}
function newReceiptNo(paidOn: string, prefix: string) {
  const fy = fyOf(paidOn);
  return `${prefix}/${fyShort(fy)}/${String(nextSeq(`receipt:${fy}`)).padStart(4, '0')}`;
}

export interface LineInput { task_id?: number | null; description?: string; sac?: string; qty?: number; rate?: number; gst_rate?: number }

/** Tasks already on a live (not cancelled) invoice. */
const billedTaskIds = (clientId: number) =>
  new Set(all<{ task_id: number }>(`SELECT il.task_id FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
    WHERE i.client_id = ? AND i.status != 'Cancelled' AND il.task_id IS NOT NULL`, [clientId]).map((r) => r.task_id));

/** Completed client tasks not on a live invoice. Firm-wide lists skip tasks without a fee (usually covered by a retainer). */
export function unbilledTasks(clientId?: number, includeNoFee = !!clientId) {
  return all(`SELECT t.id, t.reference_no, t.nature_of_work, t.client_id, t.completed_at, t.fee_amount, t.advance_amount, t.period_fy, t.period_month,
      c.name AS client_name, c.lead_code
    FROM tasks t JOIN clients c ON c.id = t.client_id
    WHERE t.status = 'Completed' ${clientId ? 'AND t.client_id = ?' : ''}
      AND NOT EXISTS (SELECT 1 FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id WHERE il.task_id = t.id AND i.status != 'Cancelled')
      AND COALESCE(t.payment_status, 'Invoice not shared') != 'Payment done'
      AND t.invoice_no IS NULL  -- invoiced by hand before GST invoicing existed
      ${includeNoFee ? '' : 'AND t.fee_amount > 0'}
    ORDER BY c.name, t.completed_at DESC`, clientId ? [clientId] : []);
}

export function computeTotals(lines: { amount: number; gst_rate: number }[], supply: 'intra' | 'inter' | 'none') {
  let subtotal = 0, cgst = 0, sgst = 0, igst = 0;
  const taxes = lines.map((l) => {
    subtotal += l.amount;
    if (supply === 'none') return 0;
    if (supply === 'inter') { const t = r2(l.amount * l.gst_rate / 100); igst += t; return t; }
    const half = r2(l.amount * l.gst_rate / 200); cgst += half; sgst += half; return half * 2;
  });
  subtotal = r2(subtotal); cgst = r2(cgst); sgst = r2(sgst); igst = r2(igst);
  return { taxes, subtotal, cgst, sgst, igst, total: r2(subtotal + cgst + sgst + igst) };
}

export function createInvoice(b: any, userId: number) {
  const clientId = Number(b.client_id);
  const client = get('SELECT * FROM clients WHERE id = ?', [clientId]);
  if (!client) throw bad('Select a client');
  const s = billingSettings();
  const invoiceDate = typeof b.invoice_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.invoice_date) ? b.invoice_date : today();
  if (invoiceDate > today()) throw bad('The invoice date cannot be in the future');
  const dueDate = typeof b.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.due_date)
    ? b.due_date : new Date(Date.parse(invoiceDate) + s.payment_terms_days * 86400_000).toISOString().slice(0, 10);
  if (dueDate < invoiceDate) throw bad('The due date cannot be before the invoice date');

  const raw: LineInput[] = Array.isArray(b.lines) ? b.lines : [];
  if (!raw.length) throw bad('Add at least one line');
  if (raw.length > 50) throw bad('An invoice can have at most 50 lines');
  const already = billedTaskIds(clientId);
  const seen = new Set<number>();
  const lines = raw.map((l, i) => {
    const taskId = l.task_id ? Number(l.task_id) : null;
    if (taskId) {
      const t = get('SELECT id, client_id, status, nature_of_work, reference_no FROM tasks WHERE id = ?', [taskId]);
      if (!t || t.client_id !== clientId) throw bad(`Line ${i + 1}: the task does not belong to this client`);
      if (t.status !== 'Completed') throw bad(`Line ${i + 1}: task ${t.reference_no} is not completed yet`);
      if (already.has(taskId) || seen.has(taskId)) throw bad(`Line ${i + 1}: task ${t.reference_no} is already on another invoice`);
      seen.add(taskId);
    }
    const description = String(l.description ?? '').trim().slice(0, 300);
    if (!description) throw bad(`Line ${i + 1}: enter a description`);
    const qty = Number(l.qty ?? 1), rate = Number(l.rate);
    if (!(qty > 0)) throw bad(`Line ${i + 1}: quantity must be more than zero`);
    if (!Number.isFinite(rate) || rate < 0) throw bad(`Line ${i + 1}: enter the rate`);
    const gst_rate = s.gst_registered ? Number(l.gst_rate ?? s.default_gst_rate) : 0;
    if (!(GST_RATES as readonly number[]).includes(gst_rate)) throw bad(`Line ${i + 1}: GST rate must be 0, 5, 12, 18 or 28`);
    const sac = String(l.sac ?? s.default_sac).trim().slice(0, 8) || null;
    if (sac && !/^\d{4,8}$/.test(sac)) throw bad(`Line ${i + 1}: SAC must be 4 to 8 digits`);
    return { task_id: taskId, description, sac, qty, rate, gst_rate, amount: r2(qty * rate) };
  });

  const clientGstin = client.gst_registered && client.gstin ? String(client.gstin) : '';
  const pos = String(b.place_of_supply || clientGstin.slice(0, 2) || s.state_code);
  if (!/^\d{2}$/.test(pos)) throw bad('Select the place of supply');
  const supply: 'intra' | 'inter' | 'none' = !s.gst_registered ? 'none' : pos === s.state_code ? 'intra' : 'inter';
  const totals = computeTotals(lines, supply);
  if (!(totals.total > 0)) throw bad('The invoice total must be more than zero');

  return tx(() => {
    const id = insert('invoices', {
      invoice_no: newInvoiceNo(invoiceDate, s.invoice_prefix), client_id: clientId, invoice_date: invoiceDate, due_date: dueDate,
      place_of_supply: pos, supply_type: supply,
      bill_to_name: String(b.bill_to_name || client.name).slice(0, 200), bill_to_address: String(b.bill_to_address ?? client.registered_address ?? '').slice(0, 500) || null,
      bill_to_gstin: clientGstin || null,
      subtotal: totals.subtotal, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total,
      status: 'Issued', notes: b.notes ? String(b.notes).slice(0, 1000) : null, created_by: userId,
    });
    lines.forEach((l, i) => insert('invoice_lines', { invoice_id: id, ...l, tax: totals.taxes[i] }));
    syncTasks(id, userId);
    const inv = get('SELECT * FROM invoices WHERE id = ?', [id]);
    emit('invoice.created', { id, invoice_no: inv.invoice_no, client_id: clientId, client_name: client.name, invoice_date: inv.invoice_date, due_date: inv.due_date,
      subtotal: inv.subtotal, cgst: inv.cgst, sgst: inv.sgst, igst: inv.igst, total: inv.total, lines });
    return id;
  });
}

/** Recompute amount_paid / status from receipts. */
function refreshInvoice(invoiceId: number) {
  const inv = get('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  if (!inv || inv.status === 'Cancelled') return inv;
  const paid = r2(get<{ s: number }>('SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE invoice_id = ? AND voided = 0', [invoiceId])!.s);
  const status = paid <= 0 ? 'Issued' : paid + 0.005 >= inv.total ? 'Paid' : 'Partially paid';
  update('invoices', invoiceId, { amount_paid: paid, status, updated_at: new Date().toISOString() });
  return { ...inv, amount_paid: paid, status };
}

/** Mirror the invoice onto each linked task's payment fields (spec 5.4 payment status). */
function syncTasks(invoiceId: number, userId: number | null) {
  const inv = get('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  const lines = all('SELECT * FROM invoice_lines WHERE invoice_id = ? AND task_id IS NOT NULL', [invoiceId]);
  const lastPay = get('SELECT * FROM payments WHERE invoice_id = ? AND voided = 0 ORDER BY paid_on DESC, id DESC LIMIT 1', [invoiceId]);
  for (const l of lines) {
    const t = get('SELECT * FROM tasks WHERE id = ?', [l.task_id]);
    if (!t) continue;
    let next: Record<string, unknown>;
    if (inv.status === 'Cancelled') {
      next = { invoice_no: null, invoice_amount: null, invoice_date: null, payment_status: 'Invoice not shared', txn_date: null, txn_id: null };
    } else {
      next = {
        invoice_no: inv.invoice_no, invoice_amount: r2(l.amount + l.tax), invoice_date: inv.invoice_date,
        payment_status: inv.status === 'Paid' ? 'Payment done' : 'Invoice shared – payment pending',
        txn_date: inv.status === 'Paid' ? lastPay?.paid_on ?? null : null,
        txn_id: inv.status === 'Paid' ? (lastPay?.reference || lastPay?.receipt_no) ?? null : null,
      };
    }
    if (t.payment_status !== next.payment_status)
      logTask(t.id, userId, 'payment_status', t.payment_status, next.payment_status as string, `Invoice ${inv.invoice_no}`);
    update('tasks', t.id, { ...next, updated_at: new Date().toISOString() });
  }
}

export function cancelInvoice(invoiceId: number, reason: string, userId: number) {
  const inv = get('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  if (!inv) throw notFound('Invoice');
  if (inv.status === 'Cancelled') throw bad('This invoice is already cancelled');
  if (get('SELECT 1 FROM payments WHERE invoice_id = ? AND voided = 0', [invoiceId])) throw bad('Void the payments on this invoice before cancelling it');
  if (!reason.trim()) throw bad('Enter the reason for cancelling');
  tx(() => {
    update('invoices', invoiceId, { status: 'Cancelled', cancel_reason: reason.slice(0, 300), updated_at: new Date().toISOString() });
    syncTasks(invoiceId, userId);
  });
  emit('invoice.cancelled', { id: invoiceId, invoice_no: inv.invoice_no, client_id: inv.client_id, reason });
}

export function recordPayment(b: any, userId: number | null) {
  const s = billingSettings();
  const amount = r2(Number(b.amount));
  if (!(amount > 0)) throw bad('Enter the amount received');
  const paidOn = typeof b.paid_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.paid_on) ? b.paid_on : today();
  if (paidOn > today()) throw bad('The payment date cannot be in the future');
  const mode = String(b.mode || '');
  if (!(PAYMENT_MODES as readonly string[]).includes(mode)) throw bad(`Payment mode must be one of: ${PAYMENT_MODES.join(', ')}`);
  const reference = b.reference ? String(b.reference).trim().slice(0, 60) : null;
  if (mode !== 'Cash' && !reference) throw bad('Enter the transaction ID / cheque number');

  let clientId = Number(b.client_id) || 0;
  const invoiceId = b.invoice_id ? Number(b.invoice_id) : null;
  if (invoiceId) {
    const inv = get('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
    if (!inv) throw notFound('Invoice');
    if (inv.status === 'Cancelled') throw bad('This invoice is cancelled');
    if (clientId && clientId !== inv.client_id) throw bad('The invoice belongs to another client');
    clientId = inv.client_id;
    const balance = r2(inv.total - inv.amount_paid);
    if (amount > balance + 0.005) throw bad(`Amount is more than the balance due on ${inv.invoice_no} (₹${balance.toLocaleString('en-IN')})`);
  }
  if (!clientId || !get('SELECT 1 FROM clients WHERE id = ?', [clientId])) throw bad('Select a client');

  return tx(() => {
    const id = insert('payments', {
      receipt_no: newReceiptNo(paidOn, s.receipt_prefix), client_id: clientId, invoice_id: invoiceId, amount, paid_on: paidOn, mode, reference,
      note: b.note ? String(b.note).slice(0, 300) : null, created_by: userId,
    });
    if (invoiceId) { refreshInvoice(invoiceId); syncTasks(invoiceId, userId); }
    const p = get(`SELECT p.*, c.name AS client_name, c.assigned_to, i.invoice_no, i.created_by AS invoice_by, i.status AS invoice_status
      FROM payments p JOIN clients c ON c.id = p.client_id LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.id = ?`, [id]);
    emit('payment.received', { id, receipt_no: p.receipt_no, client_id: p.client_id, client_name: p.client_name, invoice_id: p.invoice_id, invoice_no: p.invoice_no,
      invoice_status: p.invoice_status, amount: p.amount, paid_on: p.paid_on, mode: p.mode, reference: p.reference });
    notify([p.assigned_to, p.invoice_by], { kind: 'payment', title: `Payment received: ₹${Number(p.amount).toLocaleString('en-IN')} from ${p.client_name}`,
      body: `${p.receipt_no}${p.invoice_no ? ` · ${p.invoice_no} ${String(p.invoice_status).toLowerCase()}` : ' · on account'}`, link: `/clients/${p.client_id}?tab=billing` }, userId);
    return id;
  });
}

export function voidPayment(paymentId: number, reason: string, userId: number) {
  const p = get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  if (!p) throw notFound('Payment');
  if (p.voided) throw bad('This payment is already void');
  if (!reason.trim()) throw bad('Enter the reason for voiding the payment');
  tx(() => {
    run('UPDATE payments SET voided = 1, void_reason = ? WHERE id = ?', [reason.slice(0, 300), paymentId]);
    if (p.invoice_id) { refreshInvoice(p.invoice_id); syncTasks(p.invoice_id, userId); }
  });
  return p;
}

/** Apply an on-account payment (no invoice) to an invoice of the same client. */
export function applyPayment(paymentId: number, invoiceId: number, userId: number) {
  const p = get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  if (!p || p.voided) throw notFound('Payment');
  if (p.invoice_id) throw bad('This payment is already applied to an invoice');
  const inv = get('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  if (!inv || inv.client_id !== p.client_id || inv.status === 'Cancelled') throw bad('Select an open invoice of the same client');
  if (p.amount > r2(inv.total - inv.amount_paid) + 0.005) throw bad('The payment is more than the balance due on that invoice');
  tx(() => {
    run('UPDATE payments SET invoice_id = ? WHERE id = ?', [invoiceId, paymentId]);
    refreshInvoice(invoiceId); syncTasks(invoiceId, userId);
  });
}

export function invoiceDetail(id: number) {
  const inv = get(`SELECT i.*, c.name AS client_name, c.lead_code, c.poc_email, c.poc_name, u.name AS created_by_name
    FROM invoices i JOIN clients c ON c.id = i.client_id LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?`, [id]);
  if (!inv) throw notFound('Invoice');
  const lines = all('SELECT il.*, t.reference_no FROM invoice_lines il LEFT JOIN tasks t ON t.id = il.task_id WHERE il.invoice_id = ? ORDER BY il.id', [id]);
  const payments = all('SELECT p.*, u.name AS created_by_name FROM payments p LEFT JOIN users u ON u.id = p.created_by WHERE p.invoice_id = ? ORDER BY p.paid_on, p.id', [id]);
  return { invoice: { ...inv, balance: inv.status === 'Cancelled' ? 0 : r2(inv.total - inv.amount_paid) }, lines, payments };
}

/** Client statement: invoices debit, receipts credit, with running balance. */
export function clientLedger(clientId: number) {
  const invoices = all(`SELECT id, invoice_no, invoice_date, due_date, total, amount_paid, status FROM invoices WHERE client_id = ? ORDER BY invoice_date, id`, [clientId]);
  const payments = all(`SELECT p.id, p.receipt_no, p.paid_on, p.amount, p.mode, p.reference, p.invoice_id, p.voided, p.void_reason, i.invoice_no
    FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id WHERE p.client_id = ? ORDER BY p.paid_on, p.id`, [clientId]);
  const entries = [
    ...invoices.filter((i) => i.status !== 'Cancelled').map((i) => ({ date: i.invoice_date, kind: 'invoice', ref: i.invoice_no, id: i.id, debit: i.total, credit: 0, detail: i.status === 'Paid' ? 'Invoice · paid' : 'Invoice' })),
    ...payments.filter((p) => !p.voided).map((p) => ({ date: p.paid_on, kind: 'payment', ref: p.receipt_no, id: p.id, debit: 0, credit: p.amount,
      detail: `${p.mode}${p.reference ? ` · ${p.reference}` : ''}${p.invoice_no ? ` · against ${p.invoice_no}` : ' · on account'}` })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'invoice' ? -1 : 1));
  let bal = 0;
  const rows = entries.map((e) => { bal = r2(bal + e.debit - e.credit); return { ...e, balance: bal }; });
  const invoiced = r2(entries.reduce((s, e) => s + e.debit, 0));
  const received = r2(entries.reduce((s, e) => s + e.credit, 0));
  const unapplied = r2(payments.filter((p) => !p.voided && !p.invoice_id).reduce((s, p) => s + p.amount, 0));
  const t = today();
  const overdue = r2(invoices.filter((i) => ['Issued', 'Partially paid'].includes(i.status) && i.due_date && i.due_date < t).reduce((s, i) => s + i.total - i.amount_paid, 0));
  return { rows, invoices, payments, summary: { invoiced, received, balance: r2(invoiced - received), unapplied, overdue } };
}

export function ageing(clientFilter?: { sql: string; params: unknown[] }) {
  const t = today();
  const rows = all(`SELECT i.client_id, c.name AS client_name, c.lead_code, i.id, i.invoice_no, i.due_date, i.invoice_date, i.total - i.amount_paid AS balance
    FROM invoices i JOIN clients c ON c.id = i.client_id
    WHERE i.status IN ('Issued', 'Partially paid') ${clientFilter ? `AND ${clientFilter.sql}` : ''}`, clientFilter?.params ?? []);
  const byClient = new Map<number, any>();
  for (const r of rows) {
    const days = Math.floor((Date.parse(t) - Date.parse(r.due_date || r.invoice_date)) / 86400_000);
    const bucket = days <= 0 ? 'current' : days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'd90p';
    const c = byClient.get(r.client_id) ?? { client_id: r.client_id, client_name: r.client_name, lead_code: r.lead_code, current: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0, invoices: 0, oldest_days: 0 };
    c[bucket] = r2(c[bucket] + r.balance); c.total = r2(c.total + r.balance); c.invoices++; c.oldest_days = Math.max(c.oldest_days, days);
    byClient.set(r.client_id, c);
  }
  const list = [...byClient.values()].sort((a, b) => b.total - a.total);
  const totals = list.reduce((s, c) => { for (const k of ['current', 'd30', 'd60', 'd90', 'd90p', 'total']) s[k] = r2((s[k] || 0) + c[k]); return s; }, {} as Record<string, number>);
  return { rows: list, totals };
}

// ---------- amount in words (Indian numbering) ----------
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function twoDigits(n: number) { return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`; }
function threeDigits(n: number) { const h = Math.floor(n / 100), r = n % 100; return [h ? `${ONES[h]} Hundred` : '', r ? twoDigits(r) : ''].filter(Boolean).join(' '); }
export function amountInWords(amount: number): string {
  const rupees = Math.floor(amount), paise = Math.round((amount - rupees) * 100);
  const parts: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${crore > 99 ? amountInWords(crore).replace(/^Rupees | Only$/g, '') : twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${twoDigits(paise)} Paise` : ''} Only`;
}

// ---------- recurring retainer plans ----------
export const PLAN_FREQUENCIES = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 } as const;
export type PlanFrequency = keyof typeof PLAN_FREQUENCIES;

/** Same day-of-month N months later, clamped to the month end (31 Jan + 1 → 28/29 Feb). */
export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function periodLabel(date: string, freq: PlanFrequency) {
  const n = PLAN_FREQUENCIES[freq];
  const start = date.slice(0, 7), end = addMonths(date, n - 1).slice(0, 7);
  const f = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
  return n === 1 ? f(start) : `${f(start)} – ${f(end)}`;
}

export function savePlan(b: any, userId: number, id?: number) {
  const cur = id ? get('SELECT * FROM billing_plans WHERE id = ?', [id]) : null;
  if (id && !cur) throw notFound('Retainer plan');
  const s = billingSettings();
  const m = { ...cur, ...b };
  const clientId = Number(m.client_id);
  if (!get('SELECT 1 FROM clients WHERE id = ?', [clientId])) throw bad('Select a client');
  const description = String(m.description ?? '').trim().slice(0, 200);
  if (!description) throw bad('Enter what the retainer covers');
  const amount = r2(Number(m.amount));
  if (!(amount > 0)) throw bad('Enter the retainer amount');
  const frequency = String(m.frequency) as PlanFrequency;
  if (!(frequency in PLAN_FREQUENCIES)) throw bad('Frequency must be monthly, quarterly, half-yearly or yearly');
  const gst_rate = s.gst_registered ? Number(m.gst_rate ?? s.default_gst_rate) : 0;
  if (!(GST_RATES as readonly number[]).includes(gst_rate)) throw bad('GST rate must be 0, 5, 12, 18 or 28');
  const next_date = String(m.next_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next_date)) throw bad('Enter the next invoice date');
  const end_date = m.end_date ? String(m.end_date) : null;
  if (end_date && (!/^\d{4}-\d{2}-\d{2}$/.test(end_date) || end_date < next_date)) throw bad('The end date must be after the next invoice date');
  const sac = String(m.sac ?? s.default_sac).trim() || null;
  if (sac && !/^\d{4,8}$/.test(sac)) throw bad('SAC must be 4 to 8 digits');
  const row = { client_id: clientId, description, sac, amount, gst_rate, frequency, next_date, end_date,
    auto_email: m.auto_email ? 1 : 0, active: m.active === undefined ? 1 : m.active ? 1 : 0 };
  if (id) { update('billing_plans', id, row); return id; }
  return insert('billing_plans', { ...row, created_by: userId });
}

/**
 * Raise every invoice that has fallen due on active plans (catching up missed periods, at most 12 per plan per run).
 * Returns the invoices created; emails are sent by the caller so this stays synchronous and transactional.
 */
export function runRecurring(asOf = today(), userId: number | null = null) {
  const created: { plan_id: number; invoice_id: number; auto_email: boolean }[] = [];
  const errors: { plan_id: number; error: string }[] = [];
  for (const p of all(`SELECT * FROM billing_plans WHERE active = 1 AND next_date <= ? ORDER BY id`, [asOf])) {
    let next = p.next_date as string;
    for (let i = 0; i < 12 && next <= asOf && (!p.end_date || next <= p.end_date); i++) {
      try {
        const invoiceId = createInvoice({ client_id: p.client_id, invoice_date: next,
          lines: [{ description: `${p.description} – ${periodLabel(next, p.frequency)}`, sac: p.sac, qty: 1, rate: p.amount, gst_rate: p.gst_rate }],
          notes: `Retainer billing (${p.frequency})` }, userId ?? p.created_by);
        next = addMonths(next, PLAN_FREQUENCIES[p.frequency as PlanFrequency]);
        run('UPDATE billing_plans SET next_date = ?, last_invoice_id = ?, last_error = NULL WHERE id = ?', [next, invoiceId, p.id]);
        created.push({ plan_id: p.id, invoice_id: invoiceId, auto_email: !!p.auto_email });
      } catch (e: any) {
        run('UPDATE billing_plans SET last_error = ? WHERE id = ?', [String(e.message).slice(0, 300), p.id]);
        errors.push({ plan_id: p.id, error: e.message });
        break;
      }
    }
    if (p.end_date && next > p.end_date) run('UPDATE billing_plans SET active = 0 WHERE id = ?', [p.id]);
  }
  return { created, errors };
}
