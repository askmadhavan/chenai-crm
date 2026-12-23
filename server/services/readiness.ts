// Go-live checklist: what still has to be set up before (and soon after) the firm starts using the CRM for real.
import type { Request } from 'express';
import { all, get, getSetting } from '../db.ts';
import { DEMO } from '../demo.ts';
import { billingSettings } from './billing.ts';
import { channelConfig, type Channel, type EmailConfig, type WhatsAppConfig } from './messaging.ts';
import { razorpayPublic } from './razorpay.ts';
import { autoSettings } from './scheduler.ts';
import { listBackups } from './backup.ts';

export type Level = 'required' | 'recommended' | 'optional';
export interface Check { key: string; title: string; done: boolean; level: Level; detail: string; link?: string; action?: string }

export function readiness(req: Request): { checks: Check[]; remaining_required: number; remaining_recommended: number } {
  const b = billingSettings();
  const channels = all<Channel>('SELECT * FROM channels WHERE active = 1');
  const email = channels.find((c) => c.kind === 'email' && channelConfig<EmailConfig>(c).smtp_host);
  const wa = channels.find((c) => c.kind === 'whatsapp' && channelConfig<WhatsAppConfig>(c).access_token);
  const admins = all('SELECT id, must_change_password, totp_enabled FROM users WHERE role = ? AND active = 1', ['admin']);
  const staff = get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE active = 1 AND role = 'user'`)!.n;
  const clients = get<{ n: number }>('SELECT COUNT(*) AS n FROM clients')!.n;
  const backups = listBackups();
  const lastBackupH = backups[0] ? (Date.now() - Date.parse(backups[0].at)) / 3600_000 : Infinity;
  const https = req.secure || String(req.headers['x-forwarded-proto'] || '').startsWith('https');
  const publicUrl = process.env.CRM_PUBLIC_URL || '';
  const rz = razorpayPublic();
  const auto = autoSettings();
  const checks: Check[] = [
    { key: 'demo', title: 'Demo mode is off', done: !DEMO, level: 'required', detail: DEMO ? 'CRM_DEMO=1: data resets and no messages are sent. Remove it for real use.' : 'Running with real, persistent data.' },
    { key: 'https', title: 'Served over HTTPS', done: https, level: 'required', detail: https ? 'Connections are encrypted.' : 'Open the CRM through your domain (Caddy issues the certificate automatically).' },
    { key: 'public_url', title: 'Public address set', done: /^https:\/\//.test(publicUrl), level: 'required',
      detail: publicUrl ? `Links in emails use ${publicUrl}.` : 'Set CRM_PUBLIC_URL (e.g. https://crm.yourfirm.in) so portal invitations and calendar links point to the right address.' },
    { key: 'admin_password', title: 'Admin passwords changed', done: admins.every((a) => !a.must_change_password), level: 'required',
      detail: 'Every admin has replaced the temporary first-run password.', link: '/users' },
    { key: 'firm', title: 'Firm details for invoices', done: !!b.address && (!b.gst_registered || !!b.gstin), level: 'required',
      detail: b.address ? `${b.legal_name}${b.gstin ? ` · ${b.gstin}` : ''}` : 'Add the legal name, address, GSTIN, bank and UPI details printed on invoices.', link: '/settings', action: 'Settings → Invoicing' },
    { key: 'email', title: 'Email sending set up', done: !!email, level: 'required',
      detail: email ? `Sending from ${email.address}.` : 'Add the firm’s email account (SMTP) so invoices, reminders and portal invitations can be emailed.', link: '/settings', action: 'Settings → WhatsApp numbers & email IDs' },
    { key: 'live', title: 'Messages are delivered (live mode)', done: getSetting('messaging_mode', 'simulate') === 'live', level: 'required',
      detail: 'In simulate mode messages are only logged. Switch to live once the channels test successfully.', link: '/settings', action: 'Settings → Messaging delivery mode' },
    { key: 'backups', title: 'Backups are running', done: lastBackupH < 36, level: 'required',
      detail: backups[0] ? `Last backup ${backups[0].file}. Download one regularly and keep it off the server.` : 'The server backs up every night at 2 am. Run the first one now.', link: '/system', action: 'Back up now' },
    { key: 'staff', title: 'Staff accounts created', done: staff > 0, level: 'required', detail: staff ? `${staff} staff login${staff === 1 ? '' : 's'}.` : 'Create a login for each team member and set their rights.', link: '/users' },
    { key: 'clients', title: 'Client data imported', done: clients > 0, level: 'required', detail: clients ? `${clients} clients in the CRM.` : 'Import the existing client and compliance sheet, or add clients.', link: '/clients' },
    { key: 'key', title: 'Encryption key kept safe', done: !!process.env.CRM_ENCRYPTION_KEY, level: 'recommended',
      detail: process.env.CRM_ENCRYPTION_KEY ? 'Key supplied from the environment.' : 'The key that protects portal logins is stored in the data folder. Copy secret.key (included in backups) somewhere safe, or set CRM_ENCRYPTION_KEY.' },
    { key: 'admin_2fa', title: 'Admins use two-step sign-in', done: admins.every((a) => a.totp_enabled), level: 'recommended', detail: 'User menu → Two-step sign-in.' },
    { key: 'require_2fa', title: 'Two-step sign-in required for all staff', done: !!getSetting('require_mfa', false), level: 'recommended', detail: 'Protects client portal logins and financial data.', link: '/settings', action: 'Settings → Sign-in security' },
    { key: 'auto_reminders', title: 'Automatic reminders switched on', done: !!auto.enabled, level: 'recommended', detail: 'Due-date, pending-document, payment and DSC-expiry reminders go out each morning.', link: '/settings' },
    { key: 'whatsapp', title: 'WhatsApp number connected', done: !!wa, level: 'optional', detail: wa ? `Connected: ${wa.address}.` : 'Connect the WhatsApp Cloud API for reminders and lead capture.', link: '/settings' },
    { key: 'razorpay', title: 'Online payments (Razorpay)', done: rz.configured, level: 'optional', detail: rz.configured ? 'Pay-online links are on.' : 'Optional: clients can already pay by the UPI QR on each invoice.', link: '/settings', action: 'Settings → Online payments' },
  ];
  return { checks, remaining_required: checks.filter((c) => !c.done && c.level === 'required').length,
    remaining_recommended: checks.filter((c) => !c.done && c.level === 'recommended').length };
}
