// Section 6 – reminders over multiple WhatsApp numbers and email IDs.
// Real delivery uses the WhatsApp Cloud API (Meta) and SMTP (nodemailer). A channel without credentials,
// or the global "simulate" mode, records the message as `simulated` so the workflow can be tested end-to-end.
import nodemailer from 'nodemailer';
import { all, get, insert, getSetting } from '../db.ts';
import { decrypt } from './security.ts';

export interface Channel { id: number; kind: 'whatsapp' | 'email'; label: string; address: string; config_enc: string | null; active: number; send_reminders: number; capture_leads: number }
export interface WhatsAppConfig { phone_number_id?: string; access_token?: string; verify_token?: string; app_secret?: string }
export interface EmailConfig { smtp_host?: string; smtp_port?: number; smtp_secure?: boolean; smtp_user?: string; smtp_pass?: string;
  imap_host?: string; imap_port?: number; imap_secure?: boolean; imap_user?: string; imap_pass?: string; from_name?: string }

export const channelConfig = <T>(c: Channel): T => (decrypt<T>(c.config_enc) || ({} as T));

/** {{client_name}} style placeholders; unknown placeholders are left blank. */
export function renderTemplate(text: string, vars: Record<string, unknown>) {
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, k) => {
    const v = vars[k.toLowerCase()];
    return v === null || v === undefined ? '' : String(v);
  });
}

export const TEMPLATE_VARIABLES = [
  'client_name', 'contact_name', 'lead_code', 'task_ref', 'nature_of_work', 'due_date', 'period', 'status',
  'invoice_no', 'invoice_amount', 'pending_documents', 'assignee_name', 'firm_name', 'dsc_expiry_date', 'director_name',
];

export function contextVars(opts: { clientId?: number | null; taskId?: number | null; leadId?: number | null; extra?: Record<string, unknown> }) {
  const v: Record<string, unknown> = { firm_name: getSetting('firm_name', 'Earendil') };
  if (opts.leadId) {
    const l = get('SELECT * FROM leads WHERE id = ?', [opts.leadId]);
    if (l) Object.assign(v, { client_name: l.name, contact_name: l.name, lead_code: l.lead_code });
  }
  if (opts.clientId) {
    const c = get('SELECT * FROM clients WHERE id = ?', [opts.clientId]);
    if (c) Object.assign(v, { client_name: c.name, contact_name: c.poc_name || c.name, lead_code: c.lead_code });
  }
  if (opts.taskId) {
    const t = get(`SELECT t.*, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.id = ?`, [opts.taskId]);
    if (t) Object.assign(v, {
      task_ref: t.reference_no, nature_of_work: t.nature_of_work, due_date: fmtDate(t.due_date), status: t.status,
      period: t.period_month || t.period_fy || '', invoice_no: t.invoice_no, assignee_name: t.assignee_name,
      invoice_amount: t.invoice_amount != null ? '₹' + Number(t.invoice_amount).toLocaleString('en-IN') : '',
    });
  }
  return Object.assign(v, opts.extra || {});
}
const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

export function recipientsFor(clientId?: number | null, leadId?: number | null) {
  const out = { mobile: null as string | null, email: null as string | null };
  if (clientId) {
    const c = get('SELECT poc_mobile, poc_email FROM clients WHERE id = ?', [clientId]);
    out.mobile = c?.poc_mobile || null; out.email = c?.poc_email || null;
  }
  if (leadId && (!out.mobile || !out.email)) {
    const l = get('SELECT mobile, email FROM leads WHERE id = ?', [leadId]);
    out.mobile ||= l?.mobile || null; out.email ||= l?.email || null;
  }
  return out;
}

const normalisePhone = (p: string) => {
  const d = p.replace(/[^0-9]/g, '');
  return d.length === 10 ? '91' + d : d; // default India
};

async function sendWhatsApp(ch: Channel, to: string, body: string, waTemplate?: string | null) {
  const cfg = channelConfig<WhatsAppConfig>(ch);
  if (!cfg.phone_number_id || !cfg.access_token) return { simulated: true };
  const payload = waTemplate
    ? { messaging_product: 'whatsapp', to: normalisePhone(to), type: 'template',
        template: { name: waTemplate, language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: body }] }] } }
    : { messaging_product: 'whatsapp', to: normalisePhone(to), type: 'text', text: { body, preview_url: false } };
  const r = await fetch(`https://graph.facebook.com/v21.0/${cfg.phone_number_id}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${cfg.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`WhatsApp API ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return { simulated: false };
}

export interface MailAttachment { filename: string; content: Buffer; contentType?: string }
async function sendEmail(ch: Channel, to: string, subject: string, body: string, html?: string | null, attachments?: MailAttachment[]) {
  const cfg = channelConfig<EmailConfig>(ch);
  if (!cfg.smtp_host || !cfg.smtp_user) return { simulated: true };
  const t = nodemailer.createTransport({
    host: cfg.smtp_host, port: Number(cfg.smtp_port || 587), secure: !!cfg.smtp_secure,
    auth: { user: cfg.smtp_user, pass: cfg.smtp_pass },
  });
  await t.sendMail({ from: cfg.from_name ? `"${cfg.from_name}" <${ch.address}>` : ch.address, to, subject, text: body, ...(html ? { html } : {}), ...(attachments?.length ? { attachments } : {}) });
  return { simulated: false };
}

export function pickChannel(kind: 'whatsapp' | 'email', channelId?: number | null): Channel | undefined {
  if (channelId) return get<Channel>('SELECT * FROM channels WHERE id = ? AND kind = ? AND active = 1', [channelId, kind]);
  return get<Channel>('SELECT * FROM channels WHERE kind = ? AND active = 1 AND send_reminders = 1 ORDER BY id LIMIT 1', [kind]);
}

export interface SendInput {
  channel: 'whatsapp' | 'email'; channelId?: number | null; templateId?: number | null;
  clientId?: number | null; taskId?: number | null; leadId?: number | null;
  to?: string | null; subject?: string | null; body?: string | null; reminderType?: string | null;
  trigger?: 'manual' | 'auto'; ruleKey?: string | null; userId?: number | null; extraVars?: Record<string, unknown>;
  html?: string | null; // email only: sent as the HTML part alongside the plain-text body
  attachments?: MailAttachment[]; // email only
}

export async function sendReminder(input: SendInput) {
  const tpl = input.templateId ? get('SELECT * FROM templates WHERE id = ?', [input.templateId]) : undefined;
  const vars = contextVars({ clientId: input.clientId, taskId: input.taskId, leadId: input.leadId, extra: input.extraVars });
  const body = renderTemplate(input.body ?? tpl?.body ?? '', vars).trim();
  const subject = input.channel === 'email' ? renderTemplate(input.subject ?? tpl?.subject ?? `${vars.firm_name}: reminder`, vars) : null;
  const rcpt = recipientsFor(input.clientId, input.leadId);
  const to = (input.to || (input.channel === 'whatsapp' ? rcpt.mobile : rcpt.email) || '').trim();
  if (!body) throw new Error('Message body is empty');
  if (!to) throw new Error(`No ${input.channel === 'whatsapp' ? 'mobile number' : 'email address'} on record for this recipient`);

  const ch = pickChannel(input.channel, input.channelId);
  const simulateAll = getSetting('messaging_mode', 'simulate') === 'simulate';
  let status = 'simulated'; let error: string | null = null;
  if (ch && !simulateAll) {
    try {
      const r = input.channel === 'whatsapp' ? await sendWhatsApp(ch, to, body, tpl?.wa_template_name) : await sendEmail(ch, to, subject!, body, input.html, input.attachments);
      status = r.simulated ? 'simulated' : 'sent';
    } catch (e: any) { status = 'failed'; error = e.message; }
  }
  const id = insert('reminders', {
    client_id: input.clientId ?? null, lead_id: input.leadId ?? null, task_id: input.taskId ?? null,
    channel: input.channel, channel_id: ch?.id ?? null, template_id: tpl?.id ?? null,
    reminder_type: input.reminderType ?? tpl?.reminder_type ?? 'General', recipient: to, subject, body,
    status, error, trigger: input.trigger ?? 'manual', rule_key: input.ruleKey ?? null, user_id: input.userId ?? null,
  });
  return { id, status, error, to, channel: ch?.label ?? '(no channel configured)' };
}

export const activeChannels = () => all<Channel>('SELECT * FROM channels WHERE active = 1');

export interface ChannelTestStep { step: string; ok: boolean; detail: string }

/**
 * Go-live check for one channel: verifies the stored credentials against the real provider and, when a
 * recipient is given, sends one test message. Always live (ignores simulate mode) because an admin asked for it.
 */
export async function testChannel(ch: Channel, to?: string | null): Promise<ChannelTestStep[]> {
  const steps: ChannelTestStep[] = [];
  const firm = getSetting('firm_name', 'Earendil');
  const text = `Test message from ${firm} CRM (${ch.label}). If you received this, the channel is working.`;
  if (ch.kind === 'whatsapp') {
    const cfg = channelConfig<WhatsAppConfig>(ch);
    if (!cfg.phone_number_id || !cfg.access_token) {
      return [{ step: 'Credentials', ok: false, detail: 'Phone number ID and access token are required (Meta WhatsApp Cloud API).' }];
    }
    try {
      const r = await fetch(`https://graph.facebook.com/v21.0/${cfg.phone_number_id}?fields=display_phone_number,verified_name`, {
        headers: { Authorization: `Bearer ${cfg.access_token}` }, signal: AbortSignal.timeout(15000) });
      const j: any = await r.json().catch(() => ({}));
      steps.push(r.ok
        ? { step: 'Access token & number', ok: true, detail: `${j.verified_name || 'Number'} ${j.display_phone_number || ''}`.trim() }
        : { step: 'Access token & number', ok: false, detail: j?.error?.message || `HTTP ${r.status}` });
    } catch (e: any) { steps.push({ step: 'Access token & number', ok: false, detail: e.message }); }
    if (to && steps.every((s) => s.ok)) {
      try { await sendWhatsApp(ch, to, text); steps.push({ step: 'Test message', ok: true, detail: `Sent to ${to}. Outside a 24-hour customer window Meta only delivers approved templates.` }); }
      catch (e: any) { steps.push({ step: 'Test message', ok: false, detail: e.message }); }
    }
    return steps;
  }
  const cfg = channelConfig<EmailConfig>(ch);
  if (!cfg.smtp_host || !cfg.smtp_user) steps.push({ step: 'SMTP (sending)', ok: false, detail: 'SMTP host and user are not set.' });
  else {
    const t = nodemailer.createTransport({ host: cfg.smtp_host, port: Number(cfg.smtp_port || 587), secure: !!cfg.smtp_secure,
      auth: { user: cfg.smtp_user, pass: cfg.smtp_pass }, connectionTimeout: 15000 });
    try {
      await t.verify(); steps.push({ step: 'SMTP (sending)', ok: true, detail: `Logged in to ${cfg.smtp_host}` });
      if (to) {
        try { await sendEmail(ch, to, `${firm} CRM: channel test`, text); steps.push({ step: 'Test message', ok: true, detail: `Sent to ${to}` }); }
        catch (e: any) { steps.push({ step: 'Test message', ok: false, detail: e.message }); }
      }
    } catch (e: any) { steps.push({ step: 'SMTP (sending)', ok: false, detail: e.message }); }
  }
  if (ch.capture_leads) {
    if (!cfg.imap_host || !cfg.imap_user) steps.push({ step: 'IMAP (lead capture)', ok: false, detail: 'Lead capture is on but IMAP host and user are not set.' });
    else {
      const { ImapFlow } = await import('imapflow');
      const c = new ImapFlow({ host: cfg.imap_host, port: Number(cfg.imap_port || 993), secure: cfg.imap_secure !== false,
        auth: { user: cfg.imap_user, pass: cfg.imap_pass || '' }, logger: false });
      try { await c.connect(); await c.logout(); steps.push({ step: 'IMAP (lead capture)', ok: true, detail: `Logged in to ${cfg.imap_host}` }); }
      catch (e: any) { steps.push({ step: 'IMAP (lead capture)', ok: false, detail: e.message }); }
    }
  }
  return steps;
}

/**
 * Staff-facing email (daily digest, error alerts). Uses the first active email channel, honours simulate mode,
 * and is not written to the client reminder log.
 */
export async function sendInternalEmail(to: string, subject: string, text: string, html?: string) {
  const ch = get<Channel>(`SELECT * FROM channels WHERE kind = 'email' AND active = 1 ORDER BY send_reminders DESC, id LIMIT 1`);
  if (!ch || getSetting('messaging_mode', 'simulate') === 'simulate') return { status: 'simulated' as const };
  try {
    const r = await sendEmail(ch, to, subject, text, html);
    return { status: r.simulated ? ('simulated' as const) : ('sent' as const) };
  } catch (e: any) { return { status: 'failed' as const, error: e.message as string }; }
}
