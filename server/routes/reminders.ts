// Section 6 – channels (multiple WhatsApp numbers / email IDs), templates, sending, log; inbound lead webhooks.
import { Router, type Request } from 'express';
import crypto from 'node:crypto';
import { all, get, insert, run, update, getSetting } from '../db.ts';
import { assertPerm, bad, notFound, paginate, requireAdmin, requireAuth, requirePerm, str, int, bool, oneOf } from '../http.ts';
import { REMINDER_TYPES } from '../constants.ts';
import { audit, encrypt, decrypt } from '../services/security.ts';
import { contextVars, renderTemplate, sendReminder, recipientsFor, testChannel, type Channel, type WhatsAppConfig } from '../services/messaging.ts';
import { captureInbound } from '../services/leads.ts';
import { runAutoReminders, pollEmailLeads } from '../services/scheduler.ts';
import { handleRazorpayEvent, verifyRazorpaySignature } from '../services/razorpay.ts';

export const reminders = Router();

// ---------- inbound webhooks (no session; authenticated by token / signature) ----------
export const webhooks = Router();

// Razorpay payment-link events (online payments against invoices). Signature over the raw body.
webhooks.post('/razorpay', (req: Request & { rawBody?: Buffer }, res) => {
  if (!req.rawBody || !verifyRazorpaySignature(req.rawBody, String(req.headers['x-razorpay-signature'] || ''))) return res.status(400).json({ error: 'Invalid signature' });
  const r = handleRazorpayEvent(req.body);
  audit(null, 'razorpay.webhook', 'invoice', (r as any).invoice_id ?? null, { event: req.body?.event, ...r });
  res.json({ ok: true, ...r });
});

/** Constant-time string comparison for tokens and signatures. */
const safeEq = (a: string, b: string) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// WhatsApp Cloud API verification handshake
webhooks.get('/whatsapp', (req, res) => {
  const token = getSetting('whatsapp_verify_token', '');
  if (req.query['hub.mode'] === 'subscribe' && token && safeEq(String(req.query['hub.verify_token'] ?? ''), token)) return res.send(String(req.query['hub.challenge'] ?? ''));
  res.sendStatus(403);
});

webhooks.post('/whatsapp', (req: Request & { rawBody?: Buffer }, res) => {
  // verify X-Hub-Signature-256 when an app secret is configured on any WhatsApp channel
  const secrets = all('SELECT config_enc FROM channels WHERE kind = ? AND active = 1', ['whatsapp'])
    .map((c) => decrypt<WhatsAppConfig>(c.config_enc)?.app_secret).filter(Boolean) as string[];
  if (secrets.length) {
    const sig = String(req.headers['x-hub-signature-256'] || '');
    const ok = secrets.some((s) => safeEq(sig, 'sha256=' + crypto.createHmac('sha256', s).update(req.rawBody || Buffer.from('')).digest('hex')));
    if (!ok) return res.sendStatus(401);
  }
  let created = 0;
  for (const entry of req.body?.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {};
    const phoneId = v.metadata?.phone_number_id;
    const channel = phoneId ? all('SELECT * FROM channels WHERE kind = ? AND active = 1 AND capture_leads = 1', ['whatsapp'])
      .find((c) => decrypt<WhatsAppConfig>(c.config_enc)?.phone_number_id === phoneId) : undefined;
    if (phoneId && !channel) continue; // number not configured for lead capture
    const names = new Map((v.contacts || []).map((c: any) => [c.wa_id, c.profile?.name]));
    for (const m of v.messages || []) {
      const body = m.text?.body || m.button?.text || m.interactive?.button_reply?.title || (m.type ? `[${m.type} message]` : '');
      const r = captureInbound({ channel: 'WhatsApp', name: (names.get(m.from) as string) || null, mobile: '+' + m.from, body, ref: m.id });
      if (r.created) created++;
    }
  }
  res.json({ ok: true, created });
});

// Generic inbound email webhook (SendGrid Inbound Parse, Mailgun routes, Postmark, Zapier…). ?key=<inbound_email_key>
webhooks.post('/email', (req, res) => {
  const key = getSetting('inbound_email_key', '');
  if (!key || !safeEq(String(req.query.key ?? ''), key)) return res.sendStatus(401);
  const b = req.body || {};
  const fromRaw: string = b.from || b.From || b.sender || '';
  const m = fromRaw.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/);
  const email = (m ? m[2] : fromRaw).trim();
  if (!email.includes('@')) throw bad('Missing sender email');
  const r = captureInbound({ channel: 'Email', name: (m?.[1] || b.FromName || '').trim() || null, email,
    subject: b.subject || b.Subject || null, body: String(b.text || b['body-plain'] || b.TextBody || b.html || '').slice(0, 8000),
    ref: b['Message-Id'] || b.MessageID || b.message_id || null });
  res.json({ ok: true, ...r });
});

// ---------- authenticated routes ----------
reminders.use(requireAuth);

reminders.get('/log', (req, res) => {
  const where = ['1=1']; const p: unknown[] = [];
  if (req.query.client_id) { where.push('r.client_id = ?'); p.push(Number(req.query.client_id)); }
  if (req.query.status) { where.push('r.status = ?'); p.push(req.query.status); }
  if (req.query.channel) { where.push('r.channel = ?'); p.push(req.query.channel); }
  if (req.query.trigger) { where.push('r.trigger = ?'); p.push(req.query.trigger); }
  const pg = paginate(req, 1000);
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM reminders r WHERE ${where.join(' AND ')}`, p)!.n;
  const rows = all(`SELECT r.*, c.name AS client_name, c.lead_code, l.name AS lead_name, t.reference_no, tp.name AS template_name, u.name AS user_name, ch.label AS channel_label
    FROM reminders r LEFT JOIN clients c ON c.id = r.client_id LEFT JOIN leads l ON l.id = r.lead_id LEFT JOIN tasks t ON t.id = r.task_id
    LEFT JOIN templates tp ON tp.id = r.template_id LEFT JOIN users u ON u.id = r.user_id LEFT JOIN channels ch ON ch.id = r.channel_id
    WHERE ${where.join(' AND ')} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  res.json({ rows, total, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(total / pg.limit)) });
});

reminders.post('/preview', (req, res) => {
  const b = req.body || {};
  const tpl = b.template_id ? get('SELECT * FROM templates WHERE id = ?', [Number(b.template_id)]) : null;
  const vars = contextVars({ clientId: int(b.client_id), taskId: int(b.task_id), leadId: int(b.lead_id) });
  const rc = recipientsFor(int(b.client_id), int(b.lead_id));
  res.json({ body: renderTemplate(b.body ?? tpl?.body ?? '', vars), subject: renderTemplate(b.subject ?? tpl?.subject ?? '', vars), recipients: rc, vars });
});

reminders.post('/send', requirePerm('send_reminders'), async (req, res) => {
  const b = req.body || {};
  const channel = oneOf(b.channel, ['whatsapp', 'email'] as const, 'Channel');
  if (!channel) throw bad('Select WhatsApp or email');
  try {
    const r = await sendReminder({ channel, channelId: int(b.channel_id), templateId: int(b.template_id), clientId: int(b.client_id), taskId: int(b.task_id),
      leadId: int(b.lead_id), to: str(b.to, 120), subject: str(b.subject, 200), body: b.body ?? null, userId: req.user!.id, reminderType: str(b.reminder_type, 60) });
    res.json(r);
  } catch (e: any) { throw bad(e.message); }
});

// templates
reminders.get('/templates', (_req, res) => res.json({ rows: all('SELECT * FROM templates ORDER BY reminder_type, channel, name') }));
const tplFields = (b: any) => ({
  name: str(b.name, 100), reminder_type: b.reminder_type === undefined ? undefined : oneOf(b.reminder_type, REMINDER_TYPES, 'Reminder type'),
  channel: b.channel === undefined ? undefined : oneOf(b.channel, ['whatsapp', 'email'] as const, 'Channel'),
  subject: str(b.subject, 200), body: b.body === undefined ? undefined : String(b.body).slice(0, 4000), wa_template_name: str(b.wa_template_name, 100), active: bool(b.active),
});
reminders.post('/templates', requireAdmin, (req, res) => {
  const f = tplFields(req.body || {});
  if (!f.name || !f.reminder_type || !f.channel || !f.body) throw bad('Name, reminder type, channel and message are required');
  res.status(201).json({ id: insert('templates', f) });
});
reminders.patch('/templates/:id', requireAdmin, (req, res) => {
  update('templates', Number(req.params.id), tplFields(req.body || {}));
  res.json({ ok: true });
});
reminders.delete('/templates/:id', requireAdmin, (req, res) => {
  run('UPDATE templates SET active = 0 WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

// channels (admin) — secrets are write-only
const channelOut = (c: any) => {
  const cfg = decrypt<Record<string, unknown>>(c.config_enc) || {};
  const masked: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) masked[k] = /pass|token|secret/.test(k) ? (v ? '••••••••' : '') : v;
  const { config_enc, ...rest } = c;
  return { ...rest, config: masked };
};
reminders.get('/channels', (_req, res) => res.json({ rows: all('SELECT * FROM channels ORDER BY kind, id').map(channelOut) }));
reminders.post('/channels', requireAdmin, (req, res) => {
  const b = req.body || {};
  const kind = oneOf(b.kind, ['whatsapp', 'email'] as const, 'Kind');
  if (!kind || !str(b.label) || !str(b.address)) throw bad('Kind, label and number / email ID are required');
  const id = insert('channels', { kind, label: str(b.label, 80), address: str(b.address, 120), config_enc: encrypt(b.config || {}),
    capture_leads: bool(b.capture_leads) ?? 1, send_reminders: bool(b.send_reminders) ?? 1 });
  audit(req.user!.id, 'channel.create', 'channel', id, { kind, address: b.address });
  res.status(201).json({ id });
});
reminders.patch('/channels/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const c = get('SELECT * FROM channels WHERE id = ?', [id]);
  if (!c) throw notFound('Channel');
  const b = req.body || {};
  let config_enc: string | null | undefined;
  if (b.config) {
    const old = decrypt<Record<string, unknown>>(c.config_enc) || {};
    const merged: Record<string, unknown> = { ...old };
    for (const [k, v] of Object.entries(b.config)) if (v !== '••••••••') merged[k] = v; // keep secrets that were not re-entered
    config_enc = encrypt(merged);
  }
  update('channels', id, { label: str(b.label, 80) ?? undefined, address: str(b.address, 120) ?? undefined, config_enc,
    capture_leads: bool(b.capture_leads), send_reminders: bool(b.send_reminders), active: bool(b.active) });
  audit(req.user!.id, 'channel.update', 'channel', id, Object.keys(b));
  res.json({ ok: true });
});

reminders.post('/channels/:id/test', requireAdmin, async (req, res) => {
  const ch = get<Channel>('SELECT * FROM channels WHERE id = ?', [Number(req.params.id)]);
  if (!ch) throw notFound('Channel');
  const to = str(req.body?.to, 120);
  const steps = await testChannel(ch, to);
  audit(req.user!.id, 'channel.test', 'channel', ch.id, { to, ok: steps.every((s) => s.ok) });
  res.json({ ok: steps.length > 0 && steps.every((s) => s.ok), steps });
});

reminders.post('/run-auto', requireAdmin, async (_req, res) => res.json(await runAutoReminders(true)));
reminders.post('/poll-email', requireAdmin, async (_req, res) => res.json({ results: await pollEmailLeads() }));

// Upcoming: what the scheduler would send next (transparency for staff)
reminders.get('/upcoming', (req, res) => {
  assertPerm(req, 'send_reminders');
  const t = new Date().toISOString().slice(0, 10);
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  res.json({
    due: all(`SELECT t.id, t.reference_no, t.nature_of_work, t.due_date, COALESCE(c.name, l.name) AS client_name, t.client_id, t.lead_id
      FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id
      WHERE t.status != 'Completed' AND t.due_date BETWEEN ? AND ? ORDER BY t.due_date`, [t, in14]),
    docs: all(`SELECT t.id, t.reference_no, t.nature_of_work, COALESCE(c.name, l.name) AS client_name, t.client_id, t.lead_id,
      (SELECT MAX(sent_at) FROM reminders r WHERE r.task_id = t.id) AS last_reminder
      FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id WHERE t.status = 'Docs not received'`),
    payments: all(`SELECT t.id, t.reference_no, t.nature_of_work, t.invoice_no, t.invoice_amount, COALESCE(c.name, l.name) AS client_name, t.client_id, t.lead_id,
      (SELECT MAX(sent_at) FROM reminders r WHERE r.task_id = t.id) AS last_reminder
      FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id WHERE t.payment_status = 'Invoice shared – payment pending'`),
    dsc: all(`SELECT d.id, d.name, d.dsc_expiry_date, c.name AS client_name, c.id AS client_id FROM directors d JOIN clients c ON c.id = d.client_id
      WHERE d.dsc_with_earendil = 1 AND d.dsc_expiry_date BETWEEN ? AND date(?, '+60 days') ORDER BY d.dsc_expiry_date`, [t, t]),
  });
});
