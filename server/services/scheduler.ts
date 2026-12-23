// Background jobs: automatic reminders (section 6 / open point "reminder triggers and schedule") and
// IMAP polling of email IDs flagged for lead capture (section 5.1).
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { all, get, run, getSetting } from '../db.ts';
import { activeChannels, channelConfig, sendReminder, type EmailConfig } from './messaging.ts';
import { captureInbound } from './leads.ts';
import { today } from './periods.ts';
import { getSetting as gs, setSetting } from '../db.ts';
import { runRecurring } from './billing.ts';
import { emailInvoice } from './invoice-mail.ts';
import { sendScheduledReports } from '../routes/reports.ts';
import { sendDigests } from './digest.ts';
import { deliverWebhooks } from './events.ts';
import { runBackup } from './backup.ts';
import { logError } from './monitoring.ts';

/** Once a day: raise retainer invoices that have fallen due (emailing those set to auto-email) and send scheduled reports. */
export async function runDailyJobs(force = false) {
  const day = today();
  if (!force && (gs('daily_jobs_last_run', '') === day || new Date().getHours() < 7)) return null; // after 7 am local, once a day
  setSetting('daily_jobs_last_run', day);
  const r = runRecurring(day);
  for (const c of r.created) if (c.auto_email) await emailInvoice(c.invoice_id).catch((e) => console.error('[scheduler] retainer email', e.message));
  const reports = await sendScheduledReports();
  const digests = await sendDigests();
  return { invoices: r.created.length, errors: r.errors.length, reports, digests };
}

/** Nightly backup at 02:00 local time (or the first tick after it), once per day. Off in the demo. */
export function runNightlyBackup(now = new Date()) {
  if (process.env.CRM_DEMO === '1' || process.env.CRM_BACKUP_DISABLED === '1') return null;
  const day = now.toISOString().slice(0, 10);
  if (now.getHours() < 2 || gs('backup_last_run', '') === day) return null;
  setSetting('backup_last_run', day);
  try {
    const r = runBackup();
    setSetting('backup_last_result', { ok: true, at: new Date().toISOString(), file: r.file, bytes: r.bytes });
    return r;
  } catch (e: any) {
    setSetting('backup_last_result', { ok: false, at: new Date().toISOString(), error: e.message });
    logError(e);
    return null;
  }
}

export interface AutoReminderSettings {
  enabled: boolean;
  channels: ('whatsapp' | 'email')[];
  due_days_before: number[];        // e.g. [7, 3, 1]
  docs_every_days: number;          // "Docs not received" follow-up cadence
  payment_every_days: number;       // "Invoice shared – payment pending" cadence
  dsc_expiry_days_before: number;
  run_hour: number;                 // local hour to send (0-23)
}
export const DEFAULT_AUTO: AutoReminderSettings = {
  enabled: false, channels: ['whatsapp', 'email'], due_days_before: [7, 3, 1],
  docs_every_days: 3, payment_every_days: 7, dsc_expiry_days_before: 30, run_hour: 10,
};
export const autoSettings = (): AutoReminderSettings => ({ ...DEFAULT_AUTO, ...getSetting('auto_reminders', {}) });

const templateFor = (type: string, channel: string) =>
  get<{ id: number }>('SELECT id FROM templates WHERE reminder_type = ? AND channel = ? AND active = 1 ORDER BY id LIMIT 1', [type, channel]);
const alreadySent = (ruleKey: string, withinDays?: number) =>
  !!get(`SELECT 1 FROM reminders WHERE rule_key = ? AND status IN ('sent','simulated') ${withinDays ? `AND sent_at >= datetime('now', '-${Math.floor(withinDays)} days')` : ''} LIMIT 1`, [ruleKey]);

async function fire(type: string, ruleKey: string, target: { clientId?: number | null; taskId?: number | null; leadId?: number | null; extra?: Record<string, unknown> }, s: AutoReminderSettings, within?: number) {
  let n = 0;
  for (const ch of s.channels) {
    const key = `${ruleKey}:${ch}`;
    if (alreadySent(key, within)) continue;
    const tpl = templateFor(type, ch);
    if (!tpl) continue;
    try {
      await sendReminder({ channel: ch, templateId: tpl.id, clientId: target.clientId, taskId: target.taskId, leadId: target.leadId,
        reminderType: type, trigger: 'auto', ruleKey: key, extraVars: target.extra });
      n++;
    } catch { /* missing contact details: skip silently, visible as "no reminder" on the task */ }
  }
  return n;
}

export async function runAutoReminders(force = false) {
  const s = autoSettings();
  if (!s.enabled && !force) return { skipped: true, sent: 0 };
  let sent = 0;
  const t = today();
  // 1. Upcoming due dates
  for (const d of s.due_days_before) {
    const target = new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
    const tasks = all(`SELECT id, client_id, lead_id FROM tasks WHERE status != 'Completed' AND due_date = ?`, [target]);
    for (const tk of tasks) sent += await fire('Upcoming filing due date', `due:${tk.id}:${d}`, { clientId: tk.client_id, taskId: tk.id, leadId: tk.lead_id }, s);
  }
  // 2. Pending documents
  for (const tk of all(`SELECT id, client_id, lead_id FROM tasks WHERE status = 'Docs not received'`))
    sent += await fire('Pending documents', `docs:${tk.id}`, { clientId: tk.client_id, taskId: tk.id, leadId: tk.lead_id }, s, s.docs_every_days);
  // 3. Payment due
  for (const tk of all(`SELECT id, client_id, lead_id FROM tasks WHERE payment_status = 'Invoice shared – payment pending'`))
    sent += await fire('Payment due', `pay:${tk.id}`, { clientId: tk.client_id, taskId: tk.id, leadId: tk.lead_id }, s, s.payment_every_days);
  // 4. DSC expiry (DSC held with Earendil)
  const limit = new Date(Date.now() + s.dsc_expiry_days_before * 86400000).toISOString().slice(0, 10);
  for (const dr of all(`SELECT d.id, d.client_id, d.name, d.dsc_expiry_date FROM directors d JOIN clients c ON c.id = d.client_id
                         WHERE c.status = 'Active' AND d.dsc_with_earendil = 1 AND d.dsc_expiry_date BETWEEN ? AND ?`, [t, limit]))
    sent += await fire('DSC expiry', `dsc:${dr.id}:${dr.dsc_expiry_date}`, { clientId: dr.client_id,
      extra: { director_name: dr.name, dsc_expiry_date: new Date(dr.dsc_expiry_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) } }, s);
  run(`INSERT INTO settings (key, value) VALUES ('auto_reminders_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [JSON.stringify(new Date().toISOString())]);
  return { skipped: false, sent };
}

const AUTO_REPLY = /(no-?reply|mailer-daemon|postmaster|notifications?@|bounce)/i;

export async function pollEmailLeads() {
  const results: { channel: string; created: number; appended: number; error?: string }[] = [];
  for (const ch of activeChannels().filter((c) => c.kind === 'email' && c.capture_leads)) {
    const cfg = channelConfig<EmailConfig>(ch);
    if (!cfg.imap_host || !cfg.imap_user) continue;
    const r = { channel: ch.label, created: 0, appended: 0 } as (typeof results)[number];
    const client = new ImapFlow({ host: cfg.imap_host, port: Number(cfg.imap_port || 993), secure: cfg.imap_secure !== false,
      auth: { user: cfg.imap_user, pass: cfg.imap_pass || '' }, logger: false });
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const uids = (await client.search({ seen: false }, { uid: true })) || [];
        for (const uid of uids.slice(0, 100)) {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (!msg || !msg.source) continue;
          const mail = await simpleParser(msg.source);
          const from = mail.from?.value?.[0];
          if (!from?.address || AUTO_REPLY.test(from.address) || from.address.toLowerCase() === ch.address.toLowerCase()) {
            await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
            continue;
          }
          const out = captureInbound({ channel: 'Email', name: from.name || null, email: from.address, subject: mail.subject || null,
            body: (mail.text || '').trim().slice(0, 8000), ref: mail.messageId || `${ch.id}:${uid}` });
          if (out.created) r.created++; else if (!(out as any).duplicate) r.appended++;
          await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        }
      } finally { lock.release(); }
      await client.logout();
      run(`UPDATE channels SET last_poll_at = datetime('now') WHERE id = ?`, [ch.id]);
    } catch (e: any) { r.error = e.message; try { await client.logout(); } catch { /* ignore */ } }
    results.push(r);
  }
  return results;
}

let started = false;
export function startScheduler() {
  if (started || process.env.CRM_DISABLE_SCHEDULER) return;
  started = true;
  const tick = async () => {
    try {
      const s = autoSettings();
      const last = getSetting<string | null>('auto_reminders_last_run', null);
      const now = new Date();
      if (s.enabled && now.getHours() >= s.run_hour && (!last || new Date(last).toDateString() !== now.toDateString())) {
        const r = await runAutoReminders();
        console.log(`[scheduler] auto reminders sent: ${r.sent}`);
      }
      runNightlyBackup();
      const daily = await runDailyJobs();
      if (daily && (daily.invoices || daily.errors || daily.reports)) console.log('[scheduler] daily jobs', daily);
      const polled = await pollEmailLeads();
      for (const p of polled) if (p.created || p.appended || p.error) console.log('[scheduler] email leads', p);
    } catch (e) { console.error('[scheduler]', e); }
  };
  setTimeout(tick, 10_000);
  // Webhook retries run every minute, independently of the slower 10-minute tick.
  setInterval(() => { deliverWebhooks().catch((e) => console.error('[webhooks]', e)); }, 60_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}
