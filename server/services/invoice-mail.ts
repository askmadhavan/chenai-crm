// Emails an invoice: plain-text summary + HTML invoice body + PDF attachment. Honours the simulate/live messaging mode.
import { run } from '../db.ts';
import { bad } from '../http.ts';
import { billingSettings, invoiceDetail } from './billing.ts';
import { renderInvoiceHtml } from './invoice-html.ts';
import { renderInvoicePdf } from './invoice-pdf.ts';
import { sendReminder } from './messaging.ts';

export async function emailInvoice(id: number, opts: { to?: string; subject?: string; userId?: number | null } = {}) {
  const d = invoiceDetail(id);
  const inv = d.invoice;
  if (inv.status === 'Cancelled') throw bad('A cancelled invoice cannot be emailed');
  const s = billingSettings();
  const to = String(opts.to || inv.poc_email || '').trim();
  if (!to) throw bad('No email address on record for this client. Enter one.');
  const amt = (n: number) => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const body = `Dear ${inv.poc_name || inv.bill_to_name},\n\nPlease find attached invoice ${inv.invoice_no} dated ${inv.invoice_date} for ${amt(inv.total)}.` +
    (inv.balance > 0 ? `\nBalance due: ${amt(inv.balance)} by ${inv.due_date}.` : '\nThis invoice is fully paid. Thank you.') +
    (s.upi_id && inv.balance > 0 ? `\n\nUPI: ${s.upi_id}` : '') +
    (s.account_no ? `\nBank: ${s.bank_name} · A/c ${s.account_no} · IFSC ${s.ifsc}` : '') +
    `\n\nRegards,\n${s.legal_name}`;
  const r = await sendReminder({
    channel: 'email', clientId: inv.client_id, to, subject: opts.subject || `Invoice ${inv.invoice_no} from ${s.legal_name}`, body,
    html: await renderInvoiceHtml(d, { forEmail: true }), reminderType: 'Invoice', userId: opts.userId ?? null,
    attachments: [{ filename: `${inv.invoice_no.replace(/\//g, '-')}.pdf`, content: await renderInvoicePdf(d), contentType: 'application/pdf' }],
  });
  if (r.status !== 'failed') run(`UPDATE invoices SET emailed_at = datetime('now') WHERE id = ?`, [id]);
  return r;
}
