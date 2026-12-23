// Client portal: a client's own people sign in (separate logins and session cookie from staff) to see filing status,
// open work, invoices (view/print/PDF, pay by UPI), shared documents, upload documents and send a message to the firm.
// Staff side: invite / deactivate portal users from the client profile.
import { emit, notify } from '../services/events.ts';
import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, DATA_DIR, get, getSetting, insert, run } from '../db.ts';
import { assertClientVisible, assertPerm, bad, HttpError, notFound, requireAuth } from '../http.ts';
import { audit, hashPassword, newToken, sha256, validatePassword, verifyPassword } from '../services/security.ts';
import { invoiceDetail, billingSettings } from '../services/billing.ts';
import { renderInvoiceHtml } from '../services/invoice-html.ts';
import { renderInvoicePdf } from '../services/invoice-pdf.ts';
import { sendReminder } from '../services/messaging.ts';
import { DOCUMENT_MAX_BYTES } from '../constants.ts';
import { fyOf, monthsOfFy } from '../services/periods.ts';
import { DEMO } from '../demo.ts';
import { decideQuote, quoteHtml } from '../services/quotes.ts';
import { ensurePaymentLink, isConfigured } from '../services/razorpay.ts';

export const PORTAL_COOKIE = 'crm_portal';
/** Client owner and intern get portal activity; fall back to admins when nobody owns the client. */
export function notifyOwners(clientId: number, n: { kind: string; title: string; body?: string; link?: string }) {
  const c = get('SELECT assigned_to, assigned_intern FROM clients WHERE id = ?', [clientId]);
  const ids = [c?.assigned_to, c?.assigned_intern].filter(Boolean);
  notify(ids.length ? ids : all(`SELECT id FROM users WHERE role = 'admin' AND active = 1`).map((u) => u.id), n);
}
const PORTAL_DAYS = 14;
const INVITE_DAYS = 7;
const DOC_DIR = path.join(DATA_DIR, 'documents');

// ================================================================ staff side
export const portalAdmin = Router(); // mounted at /api, so auth is applied per route (not router-wide)

portalAdmin.get('/clients/:id/portal-users', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  res.json({ rows: all(`SELECT id, name, email, active, last_login_at, created_at, password_hash IS NOT NULL AS activated,
    invite_expires FROM portal_users WHERE client_id = ? ORDER BY id`, [id]) });
});

function originOf(req: Request) { return process.env.CRM_PUBLIC_URL?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`; }

async function issueInvite(req: Request, portalUserId: number, sendEmail: boolean) {
  const token = newToken();
  run(`UPDATE portal_users SET invite_token_hash = ?, invite_expires = datetime('now', '+${INVITE_DAYS} days') WHERE id = ?`, [sha256(token), portalUserId]);
  const u = get('SELECT p.*, c.name AS client_name FROM portal_users p JOIN clients c ON c.id = p.client_id WHERE p.id = ?', [portalUserId]);
  const link = `${originOf(req)}/portal/invite?token=${encodeURIComponent(token)}`;
  let email: { status: string; error?: string | null } | null = null;
  if (sendEmail) {
    const firm = getSetting('firm_name', 'Earendil');
    email = await sendReminder({ channel: 'email', clientId: u.client_id, to: u.email, subject: `Your ${firm} client portal access`,
      body: `Dear ${u.name},\n\n${firm} has set up a client portal for ${u.client_name}. You can see the status of your filings, download invoices and documents, and upload documents for us.\n\nSet your password here (link valid for ${INVITE_DAYS} days):\n${link}\n\nRegards,\n${firm}`,
      reminderType: 'General', userId: req.user!.id }).catch((e) => ({ status: 'failed', error: e.message }));
  }
  return { link, email };
}

portalAdmin.post('/clients/:id/portal-users', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  assertPerm(req, 'edit');
  assertClientVisible(req, id);
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!name) throw bad('Enter the person’s name');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email address');
  if (get('SELECT 1 FROM portal_users WHERE email = ?', [email])) throw bad('This email already has portal access');
  const pid = insert('portal_users', { client_id: id, name, email, created_by: req.user!.id });
  const inv = await issueInvite(req, pid, req.body?.send_email !== false);
  audit(req.user!.id, 'portal.invite', 'client', id, { portal_user_id: pid, email }, req.ip);
  res.status(201).json({ id: pid, ...inv });
});

function staffPortalUser(req: Request) {
  const u = get('SELECT * FROM portal_users WHERE id = ?', [Number(req.params.pid)]);
  if (!u) throw notFound('Portal user');
  assertClientVisible(req, u.client_id);
  assertPerm(req, 'edit');
  return u;
}
portalAdmin.post('/portal-users/:pid/invite', requireAuth, async (req, res) => {
  const u = staffPortalUser(req);
  const inv = await issueInvite(req, u.id, req.body?.send_email !== false);
  audit(req.user!.id, 'portal.reinvite', 'client', u.client_id, { portal_user_id: u.id }, req.ip);
  res.json(inv);
});
portalAdmin.patch('/portal-users/:pid', requireAuth, (req, res) => {
  const u = staffPortalUser(req);
  const active = req.body?.active ? 1 : 0;
  run('UPDATE portal_users SET active = ? WHERE id = ?', [active, u.id]);
  if (!active) run('DELETE FROM portal_sessions WHERE portal_user_id = ?', [u.id]);
  audit(req.user!.id, active ? 'portal.activate' : 'portal.deactivate', 'client', u.client_id, { portal_user_id: u.id }, req.ip);
  res.json({ ok: true });
});

// ================================================================ portal side
export const portal = Router();
declare global { namespace Express { interface Request { portalUser?: { id: number; client_id: number; name: string; email: string } } } }

function cookieOf(req: Request) {
  const c = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(PORTAL_COOKIE + '='));
  return c ? decodeURIComponent(c.slice(PORTAL_COOKIE.length + 1)) : null;
}
function loadPortalUser(req: Request, _res: Response, next: NextFunction) {
  const t = cookieOf(req);
  if (t) {
    const u = get(`SELECT p.id, p.client_id, p.name, p.email FROM portal_sessions s JOIN portal_users p ON p.id = s.portal_user_id
      JOIN clients c ON c.id = p.client_id WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND p.active = 1`, [sha256(t)]);
    if (u) req.portalUser = u;
  }
  next();
}
const requirePortal = (req: Request, _res: Response, next: NextFunction) => (req.portalUser ? next() : next(new HttpError(401, 'Please sign in')));
portal.use(loadPortalUser);

function startPortalSession(res: Response, u: any) {
  const token = newToken();
  run(`INSERT INTO portal_sessions (token_hash, portal_user_id, expires_at) VALUES (?, ?, datetime('now', '+${PORTAL_DAYS} days'))`, [sha256(token), u.id]);
  run(`UPDATE portal_users SET last_login_at = datetime('now') WHERE id = ?`, [u.id]);
  run(`DELETE FROM portal_sessions WHERE expires_at < datetime('now')`);
  res.cookie(PORTAL_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.CRM_INSECURE_COOKIE !== '1',
    maxAge: PORTAL_DAYS * 86400_000, path: '/' });
}

const attempts = new Map<string, { n: number; until: number }>();
portal.post('/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const key = `${req.ip}|${email}`;
  const a = attempts.get(key);
  if (a && a.until > Date.now()) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  const u = get('SELECT * FROM portal_users WHERE email = ?', [email]);
  if (!u || !u.active || !u.password_hash || !verifyPassword(String(req.body?.password || ''), u.password_hash)) {
    const n = (a?.n || 0) + 1;
    attempts.set(key, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
    throw bad('Email or password is incorrect');
  }
  attempts.delete(key);
  startPortalSession(res, u);
  audit(null, 'portal.login', 'client', u.client_id, { portal_user_id: u.id }, req.ip);
  res.json({ ok: true });
});
portal.post('/accept-invite', (req, res) => {
  const token = String(req.body?.token || '');
  const u = token ? get(`SELECT * FROM portal_users WHERE invite_token_hash = ? AND invite_expires > datetime('now') AND active = 1`, [sha256(token)]) : null;
  if (!u) throw bad('This invitation link is invalid or has expired. Ask the firm to send a new one.');
  const err = validatePassword(req.body?.password);
  if (err) throw bad(err);
  run('UPDATE portal_users SET password_hash = ?, invite_token_hash = NULL, invite_expires = NULL WHERE id = ?', [hashPassword(req.body.password), u.id]);
  startPortalSession(res, u);
  audit(null, 'portal.activated', 'client', u.client_id, { portal_user_id: u.id }, req.ip);
  res.json({ ok: true });
});
portal.post('/logout', (req, res) => {
  const t = cookieOf(req);
  if (t) run('DELETE FROM portal_sessions WHERE token_hash = ?', [sha256(t)]);
  res.clearCookie(PORTAL_COOKIE, { path: '/' });
  res.json({ ok: true });
});
portal.get('/me', (req, res) => {
  if (!req.portalUser) return res.json({ user: null, demo: DEMO ? { email: 'portal@anandtextiles.example', password: process.env.CRM_DEMO_PASSWORD || 'Demo@1234' } : null });
  const c = get('SELECT name, lead_code FROM clients WHERE id = ?', [req.portalUser.client_id]);
  res.json({ user: req.portalUser, client: c, firm: billingSettings().legal_name });
});

portal.get('/summary', requirePortal, (req, res) => {
  const cid = req.portalUser!.client_id;
  const fy = fyOf();
  const months = monthsOfFy(fy);
  const client = get(`SELECT name, lead_code, entity_type, pan, gstin, cin, registered_address, poc_name, poc_email, poc_mobile, kyc_status FROM clients WHERE id = ?`, [cid]);
  const open = all(`SELECT t.id, t.reference_no, t.nature_of_work, t.status, t.due_date, t.period_month, t.period_fy FROM tasks t
    WHERE t.client_id = ? AND t.status != 'Completed' ORDER BY t.due_date IS NULL, t.due_date`, [cid]);
  const completed = all(`SELECT t.id, t.reference_no, t.nature_of_work, t.completed_at, t.period_month, t.period_fy, t.srn FROM tasks t
    WHERE t.client_id = ? AND t.status = 'Completed' ORDER BY t.completed_at DESC LIMIT 30`, [cid]);
  const gst = all(`SELECT period, return_type, status FROM gst_returns WHERE client_id = ? AND period BETWEEN ? AND ? ORDER BY period, return_type`, [cid, months[0], months[11]]);
  const invoices = all(`SELECT id, invoice_no, invoice_date, due_date, total, amount_paid, status, ROUND(total - amount_paid, 2) AS balance, pay_link_url
    FROM invoices WHERE client_id = ? AND status != 'Cancelled' ORDER BY invoice_date DESC, id DESC`, [cid]);
  const documents = all(`SELECT d.id, d.category, d.filename, d.size, d.uploaded_at, d.portal_user_id IS NOT NULL AS from_client FROM documents d
    WHERE d.client_id = ? AND d.deleted_at IS NULL ORDER BY d.uploaded_at DESC LIMIT 200`, [cid]);
  const s = billingSettings();
  res.json({ client, fy, open, completed, gst, invoices, documents, online_payments: isConfigured(),
    pay: { upi_id: s.upi_id, bank_name: s.bank_name, account_name: s.account_name, account_no: s.account_no, ifsc: s.ifsc } });
});

function portalInvoice(req: Request) {
  const inv = get('SELECT id, client_id, status FROM invoices WHERE id = ?', [Number(req.params.id)]);
  if (!inv || inv.client_id !== req.portalUser!.client_id || inv.status === 'Cancelled') throw notFound('Invoice');
  return invoiceDetail(inv.id);
}
portal.get('/invoices/:id/print', requirePortal, async (req, res) => res.type('html').send(await renderInvoiceHtml(portalInvoice(req))));
portal.get('/invoices/:id/pdf', requirePortal, async (req, res) => {
  const d = portalInvoice(req);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${d.invoice.invoice_no.replace(/\//g, '-')}.pdf"`);
  res.send(await renderInvoicePdf(d));
});

portal.get('/documents/:id/download', requirePortal, (req, res) => {
  const d = get('SELECT * FROM documents WHERE id = ? AND client_id = ? AND deleted_at IS NULL', [Number(req.params.id), req.portalUser!.client_id]);
  if (!d) throw notFound('Document');
  const file = path.join(DOC_DIR, d.storage_key);
  if (!path.resolve(file).startsWith(path.resolve(DOC_DIR) + path.sep) || !fs.existsSync(file)) throw notFound('Document');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(d.filename)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  audit(null, 'portal.document_download', 'document', d.id, { portal_user_id: req.portalUser!.id }, req.ip);
  fs.createReadStream(file).pipe(res);
});

const ALLOWED_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'heic', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'zip', 'json', 'xml']);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: DOCUMENT_MAX_BYTES, files: 10 } });
portal.post('/documents', requirePortal, (req, res, next) => {
  upload.array('files', 10)(req, res, (err: any) => (err ? next(bad(err.code === 'LIMIT_FILE_SIZE' ? `Each file must be ${DOCUMENT_MAX_BYTES / 1048576} MB or smaller` : err.message)) : next()));
}, (req, res) => {
  const pu = req.portalUser!;
  const files = (req.files as Express.Multer.File[]) || [];
  if (!files.length) throw bad('Choose at least one file');
  const names = files.map((f) => Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200));
  for (const n of names) if (!ALLOWED_EXT.has(n.split('.').pop()!.toLowerCase())) throw bad(`${n}: this file type is not allowed`);
  fs.mkdirSync(path.join(DOC_DIR, String(pu.client_id)), { recursive: true });
  const note = String(req.body?.note || '').slice(0, 300) || null;
  files.forEach((f, i) => {
    const key = `${pu.client_id}/${crypto.randomBytes(16).toString('hex')}`;
    fs.writeFileSync(path.join(DOC_DIR, key), f.buffer, { mode: 0o600 });
    insert('documents', { client_id: pu.client_id, category: 'Other', filename: names[i], mime: f.mimetype || 'application/octet-stream', size: f.size,
      storage_key: key, sha256: crypto.createHash('sha256').update(f.buffer).digest('hex'), note: note ?? `Uploaded by ${pu.name} via the client portal`,
      portal_user_id: pu.id });
  });
  run(`INSERT INTO client_notes (client_id, kind, subject, body) VALUES (?, 'Portal', ?, ?)`,
    [pu.client_id, `${files.length} document${files.length === 1 ? '' : 's'} uploaded`, `${pu.name} uploaded: ${names.join(', ')}${note ? `\n${note}` : ''}`]);
  audit(null, 'portal.document_upload', 'client', pu.client_id, { portal_user_id: pu.id, files: names }, req.ip);
  notifyOwners(pu.client_id, { kind: 'portal', title: `${pu.name} uploaded ${files.length} document${files.length === 1 ? '' : 's'}`, body: names.join(', '), link: `/clients/${pu.client_id}?tab=documents` });
  emit('portal.upload', { client_id: pu.client_id, portal_user: pu.name, files: names, note });
  res.status(201).json({ ok: true });
});

portal.post('/messages', requirePortal, (req, res) => {
  const pu = req.portalUser!;
  const body = String(req.body?.body || '').trim().slice(0, 4000);
  if (!body) throw bad('Write your message');
  run(`INSERT INTO client_notes (client_id, kind, subject, body) VALUES (?, 'Portal', ?, ?)`, [pu.client_id, `Message from ${pu.name}`, body]);
  audit(null, 'portal.message', 'client', pu.client_id, { portal_user_id: pu.id }, req.ip);
  notifyOwners(pu.client_id, { kind: 'portal', title: `Message from ${pu.name}`, body: body.slice(0, 200), link: `/clients/${pu.client_id}?tab=timeline` });
  emit('portal.message', { client_id: pu.client_id, portal_user: pu.name, body });
  res.status(201).json({ ok: true });
});

// ---------- quotations in the portal ----------
portal.get('/quotes', requirePortal, (req, res) => {
  res.json({ rows: all(`SELECT id, quote_no, quote_date, valid_until, total, status, accepted_at FROM quotes
    WHERE client_id = ? AND status != 'Draft' ORDER BY id DESC`, [req.portalUser!.client_id]) });
});
function portalQuote(req: Request) {
  const q = get(`SELECT id, client_id, status FROM quotes WHERE id = ?`, [Number(req.params.id)]);
  if (!q || q.client_id !== req.portalUser!.client_id || q.status === 'Draft') throw notFound('Quotation');
  return q;
}
portal.get('/quotes/:id/print', requirePortal, async (req, res) => res.type('html').send(await quoteHtml(portalQuote(req).id)));
portal.post('/quotes/:id/decision', requirePortal, (req, res) => {
  const q = portalQuote(req);
  const decision = req.body?.decision === 'Declined' ? 'Declined' : req.body?.decision === 'Accepted' ? 'Accepted' : null;
  if (!decision) throw bad('Choose accept or decline');
  decideQuote(q.id, decision, `${req.portalUser!.name} (client portal)`, req.body?.reason);
  audit(null, `portal.quote_${decision.toLowerCase()}`, 'quote', q.id, { portal_user_id: req.portalUser!.id }, req.ip);
  res.json({ ok: true });
});

// "Pay online" from the portal: creates or reuses the invoice's Razorpay payment link.
portal.post('/invoices/:id/pay', requirePortal, async (req, res) => {
  const d = portalInvoice(req);
  const link = await ensurePaymentLink(d.invoice.id);
  audit(null, 'portal.pay_link', 'invoice', d.invoice.id, { portal_user_id: req.portalUser!.id }, req.ip);
  res.json(link);
});
