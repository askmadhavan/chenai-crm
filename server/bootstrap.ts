// First-run defaults: referral sources, nature-of-work catalogue, reminder templates, first admin.
import crypto from 'node:crypto';
import { get, insert, run, getSetting, setSetting } from './db.ts';
import { DEFAULT_REFERRAL_SOURCES, DEFAULT_TASK_TYPES } from './constants.ts';
import { hashPassword } from './services/security.ts';
import { DEMO, DEMO_PASSWORD } from './demo.ts';

const TEMPLATES = [
  { name: 'Pending documents – WhatsApp', reminder_type: 'Pending documents', channel: 'whatsapp',
    body: 'Dear {{contact_name}}, this is a reminder from {{firm_name}} regarding {{nature_of_work}} ({{task_ref}}). We are yet to receive the documents needed to proceed. Kindly share them at the earliest. Ref: {{lead_code}}' },
  { name: 'Pending documents – Email', reminder_type: 'Pending documents', channel: 'email', subject: 'Documents pending – {{nature_of_work}} ({{task_ref}})',
    body: 'Dear {{contact_name}},\n\nWe are yet to receive the documents required for {{nature_of_work}} for {{client_name}}.\nPlease share them at the earliest so that we can complete the work on time.\n\nReference: {{task_ref}} · Client code: {{lead_code}}\n\nRegards,\n{{assignee_name}}\n{{firm_name}}' },
  { name: 'Payment due – WhatsApp', reminder_type: 'Payment due', channel: 'whatsapp',
    body: 'Dear {{contact_name}}, invoice {{invoice_no}} for {{nature_of_work}} ({{invoice_amount}}) is pending payment. Kindly arrange the payment and share the transaction reference. – {{firm_name}}' },
  { name: 'Payment due – Email', reminder_type: 'Payment due', channel: 'email', subject: 'Payment reminder – invoice {{invoice_no}}',
    body: 'Dear {{contact_name}},\n\nThis is a gentle reminder that invoice {{invoice_no}} for {{nature_of_work}} amounting to {{invoice_amount}} is pending.\nKindly arrange the payment and share the transaction ID for our records.\n\nRegards,\n{{firm_name}}' },
  { name: 'Due date – WhatsApp', reminder_type: 'Upcoming filing due date', channel: 'whatsapp',
    body: 'Dear {{contact_name}}, the due date for {{nature_of_work}} {{period}} is {{due_date}}. Please share any pending information so we can file on time. – {{firm_name}}' },
  { name: 'Due date – Email', reminder_type: 'Upcoming filing due date', channel: 'email', subject: 'Upcoming due date: {{nature_of_work}} – {{due_date}}',
    body: 'Dear {{contact_name}},\n\nThe due date for {{nature_of_work}} {{period}} for {{client_name}} is {{due_date}}.\nPlease share any pending information so that we can file on time.\n\nRegards,\n{{firm_name}}' },
  { name: 'DSC expiry – WhatsApp', reminder_type: 'DSC expiry', channel: 'whatsapp',
    body: 'Dear {{contact_name}}, the DSC of {{director_name}} expires on {{dsc_expiry_date}}. Please let us know if you would like us to renew it. – {{firm_name}}' },
  { name: 'DSC expiry – Email', reminder_type: 'DSC expiry', channel: 'email', subject: 'DSC renewal – {{director_name}}',
    body: 'Dear {{contact_name}},\n\nThe digital signature certificate (DSC) of {{director_name}} expires on {{dsc_expiry_date}}.\nPlease confirm if you would like us to process the renewal.\n\nRegards,\n{{firm_name}}' },
];

export function bootstrap() {
  if (!get('SELECT 1 FROM referral_sources LIMIT 1'))
    DEFAULT_REFERRAL_SOURCES.forEach((name, i) => insert('referral_sources', { name, sort: i }));

  for (const t of DEFAULT_TASK_TYPES) {
    if (get('SELECT 1 FROM task_types WHERE name = ?', [t.name])) continue;
    insert('task_types', { name: t.name, category: t.category, auto_kind: t.auto?.kind ?? null, auto_target: t.auto?.target ?? null,
      auto_value: t.auto?.value ?? null, client_flags: JSON.stringify(t.clientFlags ?? []) });
  }
  if (!get(`SELECT 1 FROM task_types WHERE category = 'Annual compliance'`))
    insert('task_types', { name: 'Annual compliance (retainer)', category: 'Annual compliance' });

  if (!get('SELECT 1 FROM templates LIMIT 1')) for (const t of TEMPLATES) insert('templates', t);

  if (!getSetting('inbound_email_key', '')) setSetting('inbound_email_key', crypto.randomBytes(18).toString('base64url'));
  if (!getSetting('whatsapp_verify_token', '')) setSetting('whatsapp_verify_token', crypto.randomBytes(12).toString('base64url'));

  if (!get('SELECT 1 FROM users LIMIT 1')) {
    const email = (process.env.CRM_ADMIN_EMAIL || 'admin@earendil.local').toLowerCase();
    const pw = DEMO ? DEMO_PASSWORD : process.env.CRM_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url') + '7';
    run(`INSERT INTO users (name, email, password_hash, role, permissions, must_change_password) VALUES (?,?,?,?,?,?)`,
      [process.env.CRM_ADMIN_NAME || 'Administrator', email, hashPassword(pw), 'admin', '[]', DEMO ? 0 : 1]);
    if (DEMO) return;
    console.log('\n──────────────────────────────────────────────');
    console.log(' First admin login created');
    console.log(`   email:    ${email}`);
    if (!process.env.CRM_ADMIN_PASSWORD) console.log(`   password: ${pw}   (you will be asked to change it)`);
    console.log('──────────────────────────────────────────────\n');
  }
}
