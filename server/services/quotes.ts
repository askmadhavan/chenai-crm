// Quotations (fee proposals) for clients or leads: draft → sent (email with PDF) → accepted / declined.
// An accepted quote can create the work as tasks (one per line, carrying the quoted fee) so it flows into billing.
import { all, get, insert, nextSeq, run, tx, update } from '../db.ts';
import { bad, notFound, type SessionUser } from '../http.ts';
import { GST_RATES } from '../constants.ts';
import { billingSettings, computeTotals } from './billing.ts';
import { fyOf, today } from './periods.ts';
import { emit, notify } from './events.ts';
import { renderInvoiceHtml } from './invoice-html.ts';
import { renderInvoicePdf } from './invoice-pdf.ts';
import { sendReminder } from './messaging.ts';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const QUOTE_STATUSES = ['Draft', 'Sent', 'Accepted', 'Declined'] as const;

function party(b: any) {
  if (b.client_id) {
    const c = get('SELECT * FROM clients WHERE id = ?', [Number(b.client_id)]);
    if (!c) throw bad('Unknown client');
    return { client_id: c.id, lead_id: null, name: c.name, address: c.registered_address, gstin: c.gst_registered ? c.gstin : null, email: c.poc_email };
  }
  if (b.lead_id) {
    const l = get('SELECT * FROM leads WHERE id = ?', [Number(b.lead_id)]);
    if (!l) throw bad('Unknown lead');
    return { client_id: null, lead_id: l.id, name: l.name, address: null, gstin: null, email: l.email };
  }
  throw bad('Select a client or a lead');
}

function priceLines(raw: any[], gstRegistered: boolean, defaults: { sac: string; gst: number }) {
  if (!Array.isArray(raw) || !raw.length) throw bad('Add at least one line');
  if (raw.length > 50) throw bad('A quotation can have at most 50 lines');
  return raw.map((l, i) => {
    const description = String(l.description ?? '').trim().slice(0, 300);
    if (!description) throw bad(`Line ${i + 1}: enter a description`);
    const qty = Number(l.qty ?? 1), rate = Number(l.rate);
    if (!(qty > 0)) throw bad(`Line ${i + 1}: quantity must be more than zero`);
    if (!Number.isFinite(rate) || rate < 0) throw bad(`Line ${i + 1}: enter the rate`);
    const gst_rate = gstRegistered ? Number(l.gst_rate ?? defaults.gst) : 0;
    if (!(GST_RATES as readonly number[]).includes(gst_rate)) throw bad(`Line ${i + 1}: GST rate must be 0, 5, 12, 18 or 28`);
    const sac = String(l.sac ?? defaults.sac).trim() || null;
    if (sac && !/^\d{4,8}$/.test(sac)) throw bad(`Line ${i + 1}: SAC must be 4 to 8 digits`);
    const task_type_id = l.task_type_id ? Number(l.task_type_id) : null;
    if (task_type_id && !get('SELECT 1 FROM task_types WHERE id = ?', [task_type_id])) throw bad(`Line ${i + 1}: unknown nature of work`);
    return { description, sac, qty, rate, gst_rate, amount: r2(qty * rate), task_type_id };
  });
}

export function saveQuote(b: any, userId: number, id?: number) {
  const cur = id ? get('SELECT * FROM quotes WHERE id = ?', [id]) : null;
  if (id && !cur) throw notFound('Quotation');
  if (cur && cur.status !== 'Draft' && cur.status !== 'Sent') throw bad('Only draft or sent quotations can be edited');
  const s = billingSettings();
  const p = party(cur ? { client_id: cur.client_id, lead_id: cur.lead_id, ...b } : b);
  const quoteDate = typeof b.quote_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.quote_date) ? b.quote_date : cur?.quote_date ?? today();
  const validUntil = typeof b.valid_until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.valid_until) ? b.valid_until
    : cur?.valid_until ?? new Date(Date.parse(quoteDate) + 30 * 86400_000).toISOString().slice(0, 10);
  if (validUntil < quoteDate) throw bad('Valid until cannot be before the quotation date');
  const lines = b.lines !== undefined ? priceLines(b.lines, s.gst_registered, { sac: s.default_sac, gst: s.default_gst_rate })
    : all('SELECT description, sac, qty, rate, gst_rate, amount, task_type_id FROM quote_lines WHERE quote_id = ?', [id]);
  const pos = String(b.place_of_supply || (p.gstin ? String(p.gstin).slice(0, 2) : '') || cur?.place_of_supply || s.state_code);
  const supply: 'intra' | 'inter' | 'none' = !s.gst_registered ? 'none' : pos === s.state_code ? 'intra' : 'inter';
  const t = computeTotals(lines, supply);
  const row = {
    client_id: p.client_id, lead_id: p.lead_id, quote_date: quoteDate, valid_until: validUntil, place_of_supply: pos, supply_type: supply,
    bill_to_name: p.name, bill_to_address: p.address ?? null, bill_to_gstin: p.gstin ?? null, bill_to_email: b.bill_to_email ?? p.email ?? null,
    subtotal: t.subtotal, cgst: t.cgst, sgst: t.sgst, igst: t.igst, total: t.total,
    notes: b.notes === undefined ? cur?.notes ?? null : String(b.notes || '').slice(0, 1000) || null,
  };
  return tx(() => {
    let qid = id;
    if (qid) update('quotes', qid, row);
    else {
      const fy = fyOf(quoteDate);
      qid = insert('quotes', { ...row, quote_no: `QT/${fy.slice(2, 4)}-${fy.slice(5, 7)}/${String(nextSeq(`quote:${fy}`)).padStart(4, '0')}`, status: 'Draft', created_by: userId });
    }
    run('DELETE FROM quote_lines WHERE quote_id = ?', [qid]);
    lines.forEach((l, i) => insert('quote_lines', { quote_id: qid, ...l, tax: t.taxes[i] }));
    return qid!;
  });
}

export function quoteDetail(id: number) {
  const q = get(`SELECT q.*, COALESCE(c.name, l.name) AS party_name, COALESCE(c.lead_code, l.lead_code) AS lead_code, u.name AS created_by_name,
      i.invoice_no FROM quotes q LEFT JOIN clients c ON c.id = q.client_id LEFT JOIN leads l ON l.id = q.lead_id
      LEFT JOIN users u ON u.id = q.created_by LEFT JOIN invoices i ON i.id = q.invoice_id WHERE q.id = ?`, [id]);
  if (!q) throw notFound('Quotation');
  const lines = all('SELECT ql.*, tt.name AS task_type_name FROM quote_lines ql LEFT JOIN task_types tt ON tt.id = ql.task_type_id WHERE quote_id = ? ORDER BY ql.id', [id]);
  const tasks = all(`SELECT id, reference_no, nature_of_work, status FROM tasks WHERE description LIKE ? ORDER BY id`, [`%[${q.quote_no}]%`]);
  return { quote: q, lines, tasks };
}

/** Shape a quote like an invoice for the shared HTML/PDF renderers. */
const asDoc = (d: ReturnType<typeof quoteDetail>) => ({
  invoice: { ...d.quote, invoice_no: d.quote.quote_no, invoice_date: d.quote.quote_date, due_date: d.quote.valid_until, amount_paid: 0, status: d.quote.status },
  lines: d.lines, payments: [],
});
export const quoteHtml = (id: number, forEmail = false) => renderInvoiceHtml(asDoc(quoteDetail(id)), { quote: true, forEmail });
export const quotePdf = (id: number) => renderInvoicePdf(asDoc(quoteDetail(id)), { quote: true });

export async function sendQuote(id: number, opts: { to?: string; userId: number }) {
  const d = quoteDetail(id);
  const q = d.quote;
  if (q.status === 'Accepted' || q.status === 'Declined') throw bad(`This quotation is already ${q.status.toLowerCase()}`);
  const to = String(opts.to || q.bill_to_email || '').trim();
  if (!to) throw bad('No email address on record. Enter one.');
  const s = billingSettings();
  const r = await sendReminder({
    channel: 'email', clientId: q.client_id, leadId: q.lead_id, to, subject: `Quotation ${q.quote_no} from ${s.legal_name}`,
    body: `Dear ${q.bill_to_name},\n\nPlease find attached our quotation ${q.quote_no} for ₹${Number(q.total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}, valid until ${q.valid_until}.\nTo accept, simply reply to this email${q.client_id ? ' or accept it in the client portal' : ''}.\n\nRegards,\n${s.legal_name}`,
    html: await quoteHtml(id, true), reminderType: 'General', userId: opts.userId,
    attachments: [{ filename: `${q.quote_no.replace(/\//g, '-')}.pdf`, content: await quotePdf(id), contentType: 'application/pdf' }],
  });
  if (r.status !== 'failed') {
    run(`UPDATE quotes SET status = CASE WHEN status = 'Draft' THEN 'Sent' ELSE status END, sent_at = datetime('now') WHERE id = ?`, [id]);
    emit('quote.sent', { id, quote_no: q.quote_no, client_id: q.client_id, lead_id: q.lead_id, total: q.total, to });
  }
  return r;
}

export function decideQuote(id: number, decision: 'Accepted' | 'Declined', by: string, reason?: string | null) {
  const q = get('SELECT * FROM quotes WHERE id = ?', [id]);
  if (!q) throw notFound('Quotation');
  if (q.status === 'Accepted' || q.status === 'Declined') throw bad(`This quotation is already ${q.status.toLowerCase()}`);
  if (decision === 'Accepted' && q.valid_until && q.valid_until < today()) throw bad('This quotation has expired. Ask for a revised one.');
  if (decision === 'Accepted') run(`UPDATE quotes SET status = 'Accepted', accepted_at = datetime('now'), accepted_by = ? WHERE id = ?`, [by.slice(0, 120), id]);
  else run(`UPDATE quotes SET status = 'Declined', declined_reason = ?, accepted_by = ? WHERE id = ?`, [reason?.slice(0, 300) ?? null, by.slice(0, 120), id]);
  emit(decision === 'Accepted' ? 'quote.accepted' : 'quote.declined', { id, quote_no: q.quote_no, client_id: q.client_id, lead_id: q.lead_id, total: q.total, by, reason: reason ?? null });
  notify([q.created_by], { kind: 'quote', title: `Quotation ${q.quote_no} ${decision.toLowerCase()} by ${by}`, body: `₹${Number(q.total).toLocaleString('en-IN')} · ${q.bill_to_name}`,
    link: `/billing?tab=quotes&quote=${id}` });
}

/** Turn an accepted quote into tasks: one per line, nature of work from the line, quoted fee as the task fee. */
export function createTasksFromQuote(id: number, assigneeId: number, user: SessionUser, createTask: (b: any, u: SessionUser) => any) {
  const d = quoteDetail(id);
  if (d.quote.status !== 'Accepted') throw bad('Accept the quotation first');
  if (d.tasks.length) throw bad('Tasks have already been created from this quotation');
  if (!get('SELECT 1 FROM users WHERE id = ? AND active = 1', [assigneeId])) throw bad('Select an assignee');
  return tx(() => d.lines.map((l) => createTask({
    client_id: d.quote.client_id, lead_id: d.quote.client_id ? null : d.quote.lead_id, assignee_id: assigneeId,
    task_type_id: l.task_type_id || get(`SELECT id FROM task_types WHERE name = 'General consultation'`)?.id,
    description: `${l.description} [${d.quote.quote_no}]`, fee_amount: l.amount,
  }, user)));
}
