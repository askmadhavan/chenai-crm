import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.CRM_DATA_DIR || path.resolve(import.meta.dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const DB_PATH = process.env.CRM_DB_PATH || path.join(DATA_DIR, 'crm.db');
export { DATA_DIR };

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  mobile TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','user')),
  designation TEXT,
  permissions TEXT NOT NULL DEFAULT '[]',
  reporting_to INTEGER REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS sequences (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referral_sources (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS task_types (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category TEXT NOT NULL DEFAULT 'Other',
  auto_kind TEXT,         -- compliance | gst | registration | NULL
  auto_target TEXT,       -- compliance item key / GST return type / registration step
  auto_value TEXT,        -- value set on completion
  client_flags TEXT NOT NULL DEFAULT '[]', -- ["inc20a","auditor"]
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY,
  lead_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mobile TEXT,
  email TEXT,
  service_required TEXT,
  referred_by TEXT,
  referred_by_detail TEXT,
  source TEXT NOT NULL DEFAULT 'Manual',
  source_ref TEXT,          -- WhatsApp message id / email message id
  status TEXT NOT NULL DEFAULT 'New',
  drop_reason TEXT,
  notes TEXT,
  assignee_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- lead codes can never be edited or reused
CREATE TRIGGER IF NOT EXISTS leads_code_immutable BEFORE UPDATE OF lead_code ON leads
  WHEN NEW.lead_code IS NOT OLD.lead_code
  BEGIN SELECT RAISE(ABORT, 'Lead code cannot be edited'); END;
CREATE TRIGGER IF NOT EXISTS leads_no_delete BEFORE DELETE ON leads
  BEGIN SELECT RAISE(ABORT, 'Leads cannot be deleted; mark them Dropped instead'); END;

CREATE TABLE IF NOT EXISTS lead_messages (
  id INTEGER PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  channel TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'in',
  sender TEXT,
  subject TEXT,
  body TEXT,
  ref TEXT UNIQUE,            -- provider message id, for de-duplication
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  lead_code TEXT NOT NULL,             -- carried from the originating lead (5.3)
  origin_lead_id INTEGER REFERENCES leads(id),
  name TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  registered_address TEXT,
  nature_of_activity TEXT,
  pan TEXT,
  gst_registered INTEGER NOT NULL DEFAULT 0,
  gstin TEXT,
  gst_reg_date TEXT,
  gst_scheme TEXT DEFAULT 'Monthly',   -- Monthly | QRMP | Composition
  incorporation_date TEXT,
  cin TEXT,
  website TEXT,
  status TEXT NOT NULL DEFAULT 'Active',  -- Active | Left
  left_reason TEXT,
  left_date TEXT,
  poc_name TEXT,
  poc_mobile TEXT,
  poc_email TEXT,
  poc_designation TEXT,
  referred_by TEXT,
  group_note TEXT,
  kyc_status TEXT DEFAULT 'Pending',
  onboarded_date TEXT,
  -- auto-maintained (section 3.2 / 8)
  inc20a_filed INTEGER NOT NULL DEFAULT 0,
  inc20a_filed_date TEXT,
  auditor_by_earendil INTEGER NOT NULL DEFAULT 0,
  auditor_period_from TEXT,
  auditor_period_to TEXT,
  -- default owners for compliance tracker
  assigned_to INTEGER REFERENCES users(id),
  assigned_intern INTEGER REFERENCES users(id),
  itr_preparer INTEGER REFERENCES users(id),
  -- encrypted portal credentials (3.3)
  it_login_enc TEXT,
  gst_login_enc TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name);
CREATE INDEX IF NOT EXISTS idx_clients_lead ON clients(lead_code);
CREATE TRIGGER IF NOT EXISTS clients_code_immutable BEFORE UPDATE OF lead_code ON clients
  WHEN NEW.lead_code IS NOT OLD.lead_code
  BEGIN SELECT RAISE(ABORT, 'Lead code cannot be edited'); END;

CREATE TABLE IF NOT EXISTS client_groups (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  relation TEXT NOT NULL,       -- Parent company | Subsidiary | Foreign shareholder
  name TEXT NOT NULL,
  coi TEXT,                     -- country of incorporation
  linked_client_id INTEGER REFERENCES clients(id)
);

CREATE TABLE IF NOT EXISTS directors (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT,
  pan TEXT,
  din TEXT,
  din_active INTEGER NOT NULL DEFAULT 1,
  mobile TEXT,
  email TEXT,
  is_poc INTEGER NOT NULL DEFAULT 0,
  mca_login_enc TEXT,
  dsc_with_earendil INTEGER NOT NULL DEFAULT 0,
  dsc_reg_date TEXT,
  dsc_expiry_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  reference_no TEXT NOT NULL UNIQUE,
  task_type_id INTEGER REFERENCES task_types(id),
  nature_of_work TEXT NOT NULL,
  client_id INTEGER REFERENCES clients(id),
  lead_id INTEGER REFERENCES leads(id),
  description TEXT,
  assignee_id INTEGER REFERENCES users(id),
  reporting_to_id INTEGER REFERENCES users(id),
  due_date TEXT,
  docs_received_date TEXT,
  status TEXT NOT NULL DEFAULT 'Pending',
  completed_at TEXT,
  completion_value TEXT,      -- overrides task type auto_value (e.g. ITR → Nil filed)
  period_fy TEXT,             -- '2025-26' for compliance tasks
  period_month TEXT,          -- '2026-06' for GST tasks
  gst_nature TEXT,            -- Nil | Regular
  srn TEXT,
  auditor_period_from TEXT,
  auditor_period_to TEXT,
  advance_paid INTEGER NOT NULL DEFAULT 0,
  advance_amount REAL,
  advance_date TEXT,
  fee_amount REAL,
  payment_status TEXT,        -- NULL until Completed
  invoice_no TEXT,
  invoice_amount REAL,
  invoice_date TEXT,
  txn_date TEXT,
  txn_id TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_client ON tasks(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);

CREATE TABLE IF NOT EXISTS task_history (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  note TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_history_task ON task_history(task_id);

CREATE TABLE IF NOT EXISTS lead_history (
  id INTEGER PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  user_id INTEGER REFERENCES users(id),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  note TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY,
  lead_id INTEGER REFERENCES leads(id),
  client_id INTEGER REFERENCES clients(id),
  proposed_name TEXT NOT NULL,
  entity_type TEXT,
  docs_received_date TEXT,
  handled_by INTEGER REFERENCES users(id),
  overall TEXT NOT NULL DEFAULT 'Pending',
  dsc TEXT NOT NULL DEFAULT 'Pending',
  name_reservation TEXT NOT NULL DEFAULT 'Pending',
  mca_login TEXT NOT NULL DEFAULT 'Pending',
  dsc_associated TEXT NOT NULL DEFAULT 'Pending',
  it_login TEXT NOT NULL DEFAULT 'Pending',
  remarks TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS gst_returns (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  period TEXT NOT NULL,          -- YYYY-MM
  return_type TEXT NOT NULL,
  nature TEXT,                   -- Nil | Regular
  status TEXT NOT NULL DEFAULT 'Not filed',
  source TEXT NOT NULL DEFAULT 'manual',   -- manual | auto
  task_id INTEGER REFERENCES tasks(id),
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (client_id, period, return_type)
);

CREATE TABLE IF NOT EXISTS client_gst_types (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  return_type TEXT NOT NULL,
  PRIMARY KEY (client_id, return_type)
);

CREATE TABLE IF NOT EXISTS compliance (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  fy TEXT NOT NULL,
  item TEXT NOT NULL,
  value TEXT,
  extra TEXT,                    -- SRN / remarks attached to the item
  source TEXT NOT NULL DEFAULT 'manual',   -- manual | auto | import | carried
  task_id INTEGER REFERENCES tasks(id),
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (client_id, fy, item)
);
CREATE INDEX IF NOT EXISTS idx_compliance_fy ON compliance(fy);

CREATE TABLE IF NOT EXISTS compliance_meta (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  fy TEXT NOT NULL,
  assigned_to INTEGER REFERENCES users(id),
  assigned_intern INTEGER REFERENCES users(id),
  itr_preparer INTEGER REFERENCES users(id),
  payment_remarks TEXT,
  senior_remarks TEXT,
  client_remarks TEXT,
  overall_override TEXT,
  PRIMARY KEY (client_id, fy)
);

-- dated follow-up log (replaces "no response / no response / client will send…")
CREATE TABLE IF NOT EXISTS followups (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  lead_id INTEGER REFERENCES leads(id),
  fy TEXT,
  topic TEXT,                    -- compliance item key or free topic
  note TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_followups_client ON followups(client_id);

CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('whatsapp','email')),
  label TEXT NOT NULL,
  address TEXT NOT NULL,             -- phone number / email id
  config_enc TEXT,                   -- encrypted JSON (tokens, SMTP/IMAP credentials)
  capture_leads INTEGER NOT NULL DEFAULT 1,
  send_reminders INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  last_poll_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  reminder_type TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','email')),
  subject TEXT,
  body TEXT NOT NULL,
  wa_template_name TEXT,     -- approved WhatsApp template name (Cloud API), optional
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  lead_id INTEGER REFERENCES leads(id),
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  channel TEXT NOT NULL,
  channel_id INTEGER REFERENCES channels(id),
  template_id INTEGER REFERENCES templates(id),
  reminder_type TEXT,
  recipient TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL,      -- sent | simulated | failed
  error TEXT,
  trigger TEXT NOT NULL DEFAULT 'manual',   -- manual | auto
  rule_key TEXT,             -- dedupe key for automatic reminders
  user_id INTEGER REFERENCES users(id),
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reminders_client ON reminders(client_id);
CREATE INDEX IF NOT EXISTS idx_reminders_rule ON reminders(rule_key);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  detail TEXT,
  ip TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, source, assignee_id);
CREATE INDEX IF NOT EXISTS idx_clients_status ON clients(status, entity_type, assigned_to);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(status, due_date, payment_status);
CREATE INDEX IF NOT EXISTS idx_tasks_lead ON tasks(lead_id);
CREATE INDEX IF NOT EXISTS idx_gst_period ON gst_returns(period, client_id);
CREATE INDEX IF NOT EXISTS idx_reminders_sent ON reminders(sent_at, channel, status);
`;

db.exec(SCHEMA);

// ---------- additive migrations for databases created by earlier versions ----------
function addColumn(table: string, column: string, def: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
// 3.5 "COI": keep both readings — certificate of incorporation (number + date) and country of incorporation.
addColumn('client_groups', 'coi_no', 'TEXT');
addColumn('client_groups', 'coi_date', 'TEXT');
// 7.4 KYC: a real KYC record per client (entity documents + each director's), from which KYC status is derived.
db.exec(`
CREATE TABLE IF NOT EXISTS kyc_documents (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  director_id INTEGER NOT NULL DEFAULT 0,   -- 0 = the entity itself
  doc_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',   -- Pending | Received | Verified | Not applicable
  received_date TEXT,
  note TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (client_id, director_id, doc_type)
);
CREATE INDEX IF NOT EXISTS idx_kyc_client ON kyc_documents(client_id);
`);

// Billing: GST tax invoices, payment receipts and the client ledger built from them.
db.exec(`
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  invoice_no TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  place_of_supply TEXT,            -- 2-digit state code
  supply_type TEXT NOT NULL DEFAULT 'intra',  -- intra (CGST+SGST) | inter (IGST) | none (firm not GST registered)
  bill_to_name TEXT, bill_to_address TEXT, bill_to_gstin TEXT,
  subtotal REAL NOT NULL DEFAULT 0,
  cgst REAL NOT NULL DEFAULT 0, sgst REAL NOT NULL DEFAULT 0, igst REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  amount_paid REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Issued',      -- Issued | Partially paid | Paid | Cancelled
  notes TEXT,
  cancel_reason TEXT,
  emailed_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status, due_date);
CREATE TRIGGER IF NOT EXISTS invoices_no_immutable BEFORE UPDATE OF invoice_no ON invoices
  WHEN NEW.invoice_no IS NOT OLD.invoice_no
  BEGIN SELECT RAISE(ABORT, 'Invoice number cannot be edited'); END;
CREATE TRIGGER IF NOT EXISTS invoices_no_delete BEFORE DELETE ON invoices
  BEGIN SELECT RAISE(ABORT, 'Invoices cannot be deleted; cancel them instead'); END;

CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  task_id INTEGER REFERENCES tasks(id),
  description TEXT NOT NULL,
  sac TEXT,
  qty REAL NOT NULL DEFAULT 1,
  rate REAL NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 18,
  amount REAL NOT NULL DEFAULT 0,  -- taxable value = qty × rate
  tax REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_invoice_lines_inv ON invoice_lines(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_lines_task ON invoice_lines(task_id);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  receipt_no TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  invoice_id INTEGER REFERENCES invoices(id),
  amount REAL NOT NULL,
  paid_on TEXT NOT NULL,
  mode TEXT NOT NULL,
  reference TEXT,
  note TEXT,
  voided INTEGER NOT NULL DEFAULT 0,
  void_reason TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_client ON payments(client_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);

-- Client documents (KYC proofs, returns, acknowledgements). Files live on disk under DATA_DIR/documents.
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'Other',
  director_id INTEGER NOT NULL DEFAULT 0,
  kyc_doc_type TEXT,
  task_id INTEGER REFERENCES tasks(id),
  filename TEXT NOT NULL,
  mime TEXT,
  size INTEGER NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  sha256 TEXT,
  note TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT,
  deleted_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_documents_client ON documents(client_id, deleted_at);

-- Notes, calls and meetings logged against a client, plus inbound client email.
CREATE TABLE IF NOT EXISTS client_notes (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'Note',   -- Note | Call | Meeting | Email in | WhatsApp in
  subject TEXT,
  body TEXT NOT NULL,
  happened_at TEXT NOT NULL DEFAULT (datetime('now')),
  pinned INTEGER NOT NULL DEFAULT 0,
  ref TEXT UNIQUE,                     -- provider message id for inbound messages
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_client_notes_client ON client_notes(client_id, happened_at);
`);
db.exec(`
-- Admin-defined extra fields on clients and leads
CREATE TABLE IF NOT EXISTS custom_fields (
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL,              -- client | lead
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text', -- text | number | date | select | checkbox
  options TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (entity, key)
);
CREATE TABLE IF NOT EXISTS custom_values (
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  field_id INTEGER NOT NULL REFERENCES custom_fields(id),
  value TEXT,
  PRIMARY KEY (entity, entity_id, field_id)
);

-- Recurring retainer billing
CREATE TABLE IF NOT EXISTS billing_plans (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  description TEXT NOT NULL,
  sac TEXT,
  amount REAL NOT NULL,
  gst_rate REAL NOT NULL DEFAULT 18,
  frequency TEXT NOT NULL,           -- monthly | quarterly | half-yearly | yearly
  next_date TEXT NOT NULL,
  end_date TEXT,
  auto_email INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  last_invoice_id INTEGER REFERENCES invoices(id),
  last_error TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_billing_plans_due ON billing_plans(active, next_date);

-- Saved reports (report builder), optionally emailed on a schedule
CREATE TABLE IF NOT EXISTS saved_reports (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  config TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  shared INTEGER NOT NULL DEFAULT 0,
  schedule TEXT,                     -- NULL | weekly | monthly
  recipients TEXT,                   -- comma-separated emails
  last_sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Client portal logins
CREATE TABLE IF NOT EXISTS portal_users (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  invite_token_hash TEXT,
  invite_expires TEXT,
  last_login_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS portal_sessions (
  token_hash TEXT PRIMARY KEY,
  portal_user_id INTEGER NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, id);

CREATE TABLE IF NOT EXISTS time_entries (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  work_date TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  note TEXT,
  billable INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_time_task ON time_entries(task_id);
CREATE INDEX IF NOT EXISTS idx_time_user ON time_entries(user_id, work_date);

CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY,
  quote_no TEXT NOT NULL UNIQUE,
  client_id INTEGER REFERENCES clients(id),
  lead_id INTEGER REFERENCES leads(id),
  quote_date TEXT NOT NULL,
  valid_until TEXT,
  place_of_supply TEXT,
  supply_type TEXT NOT NULL DEFAULT 'intra',
  bill_to_name TEXT, bill_to_address TEXT, bill_to_gstin TEXT, bill_to_email TEXT,
  subtotal REAL NOT NULL DEFAULT 0, cgst REAL NOT NULL DEFAULT 0, sgst REAL NOT NULL DEFAULT 0, igst REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Draft',  -- Draft | Sent | Accepted | Declined
  notes TEXT,
  sent_at TEXT, accepted_at TEXT, accepted_by TEXT, declined_reason TEXT,
  invoice_id INTEGER REFERENCES invoices(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS quote_lines (
  id INTEGER PRIMARY KEY,
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  task_type_id INTEGER REFERENCES task_types(id),
  description TEXT NOT NULL, sac TEXT, qty REAL NOT NULL DEFAULT 1, rate REAL NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 18, amount REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  scope TEXT NOT NULL DEFAULT 'read',   -- read | write
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '[]',
  secret_enc TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY,
  endpoint_id INTEGER NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | sent | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
  response_code INTEGER,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_webhook_pending ON webhook_deliveries(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS error_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  method TEXT, path TEXT, message TEXT, stack TEXT, user_id INTEGER, fingerprint TEXT
);
CREATE INDEX IF NOT EXISTS idx_error_log_at ON error_log(at);
`);
addColumn('users', 'notify_digest', 'INTEGER NOT NULL DEFAULT 1');
addColumn('invoices', 'pay_link_id', 'TEXT');
addColumn('invoices', 'pay_link_url', 'TEXT');
addColumn('users', 'calendar_token', 'TEXT');
addColumn('documents', 'portal_user_id', 'INTEGER');
// Two-step sign-in (TOTP authenticator apps)
addColumn('users', 'totp_secret_enc', 'TEXT');
addColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'totp_last_step', 'INTEGER');
addColumn('users', 'totp_recovery', 'TEXT');
// Per-user home dashboard layout (widget order, size, hidden), JSON
addColumn('users', 'dashboard_layout', 'TEXT');

// ---------- tiny helpers ----------
type Params = Record<string, unknown> | unknown[];
const norm = (v: unknown) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
const bind = (p?: Params): any[] => {
  if (p === undefined) return [];
  if (Array.isArray(p)) return p.map(norm);
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) o[k] = norm(v);
  return [o];
};

export function all<T = any>(sql: string, p?: Params): T[] {
  return db.prepare(sql).all(...bind(p)) as T[];
}
export function get<T = any>(sql: string, p?: Params): T | undefined {
  return db.prepare(sql).get(...bind(p)) as T | undefined;
}
export function run(sql: string, p?: Params) {
  return db.prepare(sql).run(...bind(p));
}
export function tx<T>(fn: () => T): T {
  if ((db as any).isTransaction) return fn(); // re-entrant: join the outer transaction
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** INSERT using only keys present in `row`. Returns new id. */
export function insert(table: string, row: Record<string, unknown>): number {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((k) => ':' + k).join(',')})`;
  const o: Record<string, unknown> = {};
  for (const k of keys) o[k] = row[k];
  return Number(run(sql, o).lastInsertRowid);
}

/** UPDATE only listed keys. */
export function update(table: string, id: number, row: Record<string, unknown>) {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  if (!keys.length) return;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = :${k}`).join(', ')} WHERE id = :__id`;
  const o: Record<string, unknown> = { __id: id };
  for (const k of keys) o[k] = row[k];
  run(sql, o);
}

export function getSetting<T = any>(key: string, fallback: T): T {
  const r = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return fallback; }
}
export function setSetting(key: string, value: unknown) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
}

/** Atomic running serial. */
export function nextSeq(name: string): number {
  run('INSERT INTO sequences (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1', [name]);
  return get<{ value: number }>('SELECT value FROM sequences WHERE name = ?', [name])!.value;
}
