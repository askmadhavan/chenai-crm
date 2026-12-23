// Razorpay Payment Links: a "Pay online" link per invoice (UPI, cards, netbanking). When Razorpay reports the link paid
// (webhook payment_link.paid, signature verified), the payment is recorded against the invoice automatically.
// Off until an admin enters API keys under Settings → Online payments.
import crypto from 'node:crypto';
import { get, getSetting, run, setSetting } from '../db.ts';
import { bad, HttpError } from '../http.ts';
import { decrypt, encrypt } from './security.ts';
import { invoiceDetail, recordPayment } from './billing.ts';

const API = () => (process.env.CRM_RAZORPAY_API || 'https://api.razorpay.com').replace(/\/$/, '');

interface Stored { enabled: boolean; key_id: string; key_secret_enc: string | null; webhook_secret_enc: string | null }
const stored = (): Stored => ({ enabled: false, key_id: '', key_secret_enc: null, webhook_secret_enc: null, ...getSetting<Partial<Stored>>('razorpay', {}) });

export function razorpayPublic() {
  const s = stored();
  return { enabled: s.enabled, key_id: s.key_id, has_secret: !!s.key_secret_enc, has_webhook_secret: !!s.webhook_secret_enc, configured: isConfigured() };
}
export const isConfigured = () => { const s = stored(); return s.enabled && !!s.key_id && !!s.key_secret_enc; };

export function saveRazorpay(b: any) {
  const s = stored();
  const next: Stored = {
    enabled: b.enabled === undefined ? s.enabled : !!b.enabled,
    key_id: b.key_id === undefined ? s.key_id : String(b.key_id).trim(),
    key_secret_enc: b.key_secret ? encrypt(String(b.key_secret).trim()) : s.key_secret_enc,
    webhook_secret_enc: b.webhook_secret ? encrypt(String(b.webhook_secret).trim()) : s.webhook_secret_enc,
  };
  if (next.key_id && !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(next.key_id)) throw bad('Key ID looks like rzp_live_… or rzp_test_…');
  if (next.enabled && (!next.key_id || !next.key_secret_enc)) throw bad('Enter the key ID and key secret to turn on online payments');
  setSetting('razorpay', next);
  return razorpayPublic();
}

async function call(path: string, body?: unknown) {
  const s = stored();
  const auth = Buffer.from(`${s.key_id}:${decrypt<string>(s.key_secret_enc)}`).toString('base64');
  let r: Response;
  try {
    r = await fetch(API() + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  } catch (e: any) {
    throw new HttpError(502, `Could not reach Razorpay (${e?.cause?.code || e?.message || 'network error'}). Try again in a minute.`);
  }
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok) throw bad(`Razorpay: ${data?.error?.description || `HTTP ${r.status}`}`);
  return data;
}

/** Create (or re-create when the balance changed) the payment link for an invoice's current balance. */
export async function ensurePaymentLink(invoiceId: number) {
  if (!isConfigured()) throw bad('Online payments are not set up. An admin can add Razorpay keys under Settings.');
  const d = invoiceDetail(invoiceId);
  const inv = d.invoice;
  if (inv.status === 'Cancelled' || !(inv.balance > 0)) throw bad('Nothing is due on this invoice');
  const amount = Math.round(inv.balance * 100);
  const existing = get('SELECT pay_link_id, pay_link_url FROM invoices WHERE id = ?', [invoiceId]);
  if (existing?.pay_link_id) {
    const cur = await call(`/v1/payment_links/${existing.pay_link_id}`).catch(() => null);
    if (cur && cur.status === 'created' && cur.amount === amount) return { id: cur.id, url: cur.short_url };
    if (cur && cur.status === 'created') await call(`/v1/payment_links/${existing.pay_link_id}/cancel`, {}).catch(() => null);
  }
  const link = await call('/v1/payment_links', {
    amount, currency: 'INR', accept_partial: false,
    reference_id: `${inv.invoice_no}#${Date.now().toString(36)}`.slice(0, 40),
    description: `Invoice ${inv.invoice_no}`.slice(0, 2048),
    customer: { name: inv.bill_to_name, ...(inv.poc_email ? { email: inv.poc_email } : {}) },
    notify: { sms: false, email: false }, reminder_enable: false,
    notes: { invoice_id: String(invoiceId), invoice_no: inv.invoice_no },
  });
  run('UPDATE invoices SET pay_link_id = ?, pay_link_url = ? WHERE id = ?', [link.id, link.short_url, invoiceId]);
  return { id: link.id, url: link.short_url };
}

export async function cancelPaymentLink(invoiceId: number) {
  const inv = get('SELECT pay_link_id FROM invoices WHERE id = ?', [invoiceId]);
  if (inv?.pay_link_id && isConfigured()) await call(`/v1/payment_links/${inv.pay_link_id}/cancel`, {}).catch(() => null);
  run('UPDATE invoices SET pay_link_id = NULL, pay_link_url = NULL WHERE id = ?', [invoiceId]);
}

export function verifyRazorpaySignature(raw: Buffer, signature: string) {
  const secret = decrypt<string>(stored().webhook_secret_enc);
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

/** Handle a verified Razorpay webhook. Idempotent: a payment id is recorded once. */
export function handleRazorpayEvent(evt: any) {
  if (evt?.event !== 'payment_link.paid') return { ignored: evt?.event };
  const link = evt.payload?.payment_link?.entity;
  const pay = evt.payload?.payment?.entity;
  if (!link || !pay?.id) return { ignored: 'missing entities' };
  if (get('SELECT 1 FROM payments WHERE reference = ?', [pay.id])) return { duplicate: true };
  const inv = get('SELECT * FROM invoices WHERE pay_link_id = ? OR id = ?', [link.id, Number(link.notes?.invoice_id) || 0]);
  if (!inv) return { ignored: 'unknown invoice' };
  const amount = Math.round(Number(pay.amount)) / 100;
  const balance = Math.round((inv.total - inv.amount_paid) * 100) / 100;
  const paidOn = new Date((Number(pay.created_at) || Date.now() / 1000) * 1000).toISOString().slice(0, 10);
  const applied = inv.status === 'Cancelled' ? 0 : Math.min(amount, balance);
  const note = `Razorpay ${pay.method ?? ''} payment via link ${link.id}`.trim();
  if (applied > 0) recordPayment({ invoice_id: inv.id, amount: applied, paid_on: paidOn, mode: 'Online (Razorpay)', reference: pay.id, note }, null);
  if (amount - applied > 0.004) recordPayment({ client_id: inv.client_id, amount: Math.round((amount - applied) * 100) / 100, paid_on: paidOn, mode: 'Online (Razorpay)',
    reference: applied > 0 ? `${pay.id}-excess` : pay.id, note: `${note} (more than the balance due; held on account)` }, null);
  run('UPDATE invoices SET pay_link_id = NULL, pay_link_url = NULL WHERE id = ?', [inv.id]);
  return { recorded: amount, invoice_id: inv.id };
}
