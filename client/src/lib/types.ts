export type PermissionKey =
  | '*'
  | 'view_all'
  | 'create'
  | 'edit'
  | 'reassign'
  | 'delete'
  | 'view_sensitive'
  | 'edit_sensitive'
  | 'billing'
  | 'send_reminders'
  | 'export'
  | 'import';

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  permissions: PermissionKey[];
  must_change_password: number;
  mfa_enabled?: boolean;
  mfa_setup_required?: boolean;
}

export interface UserSummary {
  id: number;
  name: string;
  role: 'admin' | 'user';
  designation: string | null;
  active: number;
}

export interface UserRecord extends UserSummary {
  email: string;
  mobile: string | null;
  permissions: PermissionKey[];
  reporting_to: number | null;
  last_login_at: string | null;
  must_change_password: number;
  created_at: string;
  mfa_enabled?: boolean;
}

export interface TaskTypeItem {
  id: number;
  name: string;
  category: string;
  auto_kind: 'compliance' | 'gst' | 'registration' | null;
  auto_target: string | null;
  auto_value: string | null;
  client_flags: string;
  active: number;
}

export interface ComplianceItemDef {
  key: string;
  label: string;
  llpLabel?: string;
  group: string;
  values: string[];
  applies: 'all' | 'company' | 'llp' | 'company_or_llp';
  done: string[];
}

export interface MetaData {
  entityTypes: string[];
  companyTypes: string[];
  taskStatuses: string[];
  paymentStatuses: string[];
  leadStatuses: string[];
  leadSources: string[];
  regSteps: { key: string; label: string }[];
  regStepStatuses: string[];
  gstStatuses: string[];
  gstNatures: string[];
  gstReturnTypes: string[];
  complianceItems: ComplianceItemDef[];
  overallStatuses: string[];
  clientStages: string[];
  permissions: { key: PermissionKey; label: string; hint?: string }[];
  reminderTypes: string[];
  templateVariables: string[];
  users: UserSummary[];
  referralSources: { id: number; name: string; active: number }[];
  taskTypes: TaskTypeItem[];
  fyList: string[];
  currentFy: string;
  trackerFy: string;
  messaging?: { mode: 'simulate' | 'live'; channels: number };
  demo?: { password: string; accounts: { role: string; email: string }[] } | null;
  today: string;
  firmName: string;
}

export interface LeadRecord {
  id: number;
  lead_code: string;
  name: string;
  mobile: string | null;
  email: string | null;
  service_required: string | null;
  referred_by: string | null;
  referred_by_detail: string | null;
  source: 'Manual' | 'WhatsApp' | 'Email';
  source_ref: string | null;
  status: 'New' | 'Assigned' | 'Converted' | 'Dropped';
  drop_reason: string | null;
  notes: string | null;
  assignee_id: number | null;
  assignee_name: string | null;
  created_by: number | null;
  created_by_name: string | null;
  entity_count: number;
  task_count: number;
  created_at: string;
  updated_at: string;
}

export interface ClientListRow {
  id: number;
  lead_code: string;
  name: string;
  entity_type: string;
  status: 'Active' | 'Left';
  pan: string | null;
  gstin: string | null;
  gst_registered: number;
  incorporation_date: string | null;
  cin: string | null;
  poc_name: string | null;
  poc_mobile: string | null;
  poc_email: string | null;
  referred_by: string | null;
  kyc_status: string | null;
  inc20a_filed: number;
  auditor_by_earendil: number;
  assigned_to_name: string | null;
  open_tasks: number;
  entity_age: string | null;
}

export interface MaskedCred {
  username: string;
  password: string;
  set: boolean;
}

export interface DirectorRecord {
  id: number;
  client_id: number;
  name: string;
  address: string | null;
  pan: string | null;
  din: string | null;
  din_active: number;
  mobile: string | null;
  email: string | null;
  is_poc: number;
  mca_login: MaskedCred | null;
  dsc_with_earendil: number;
  dsc_reg_date: string | null;
  dsc_expiry_date: string | null;
}

export interface ClientGroupRecord {
  id: number;
  client_id: number;
  relation: 'Parent company' | 'Subsidiary' | 'Foreign shareholder';
  name: string;
  coi: string | null;
  coi_no?: string | null;
  coi_date?: string | null;
  linked_client_id: number | null;
  linked_name: string | null;
  linked_lead_code: string | null;
}

export interface TaskRecord {
  id: number;
  reference_no: string;
  task_type_id: number | null;
  nature_of_work: string;
  category?: string;
  auto_kind?: string | null;
  auto_target?: string | null;
  client_id: number | null;
  lead_id: number | null;
  client_name: string | null;
  lead_code: string | null;
  entity_type?: string | null;
  description: string | null;
  assignee_id: number | null;
  assignee_name: string | null;
  reporting_to_id: number | null;
  reporting_to_name: string | null;
  created_by_name?: string | null;
  due_date: string | null;
  docs_received_date: string | null;
  status: string;
  completed_at: string | null;
  completion_value: string | null;
  period_fy: string | null;
  period_month: string | null;
  gst_nature: 'Nil' | 'Regular' | null;
  srn: string | null;
  auditor_period_from: string | null;
  auditor_period_to: string | null;
  advance_paid: number;
  advance_amount: number | null;
  advance_date: string | null;
  fee_amount: number | null;
  payment_status: string | null;
  invoice_no: string | null;
  invoice_amount: number | null;
  invoice_date: string | null;
  txn_date: string | null;
  txn_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface HistoryEntry {
  id: number;
  user_id: number | null;
  user_name: string | null;
  field: string;
  old_value: string | null;
  new_value: string | null;
  note: string | null;
  at: string;
  reference_no?: string;
  nature_of_work?: string;
}

export interface FollowupEntry {
  id: number;
  client_id: number | null;
  task_id: number | null;
  lead_id: number | null;
  fy: string | null;
  topic: string | null;
  note: string;
  user_id: number | null;
  user_name: string | null;
  at: string;
}

export interface RegistrationRow {
  id: number;
  lead_id: number | null;
  client_id: number | null;
  client_id_ref: number | null;
  proposed_name: string;
  client_name: string;
  entity_type: string | null;
  mobile: string | null;
  email: string | null;
  referred_by: string | null;
  lead_code: string | null;
  docs_received_date: string | null;
  handled_by: number | null;
  handled_by_name: string | null;
  overall: string;
  dsc: string;
  name_reservation: string;
  mca_login: string;
  dsc_associated: string;
  it_login: string;
  remarks: string | null;
  created_at: string;
  updated_at: string;
}

export interface GstCell {
  status: string | null;
  nature?: 'Nil' | 'Regular' | null;
  source?: string;
}

export interface GstDashboardResponse {
  fy: string;
  months: string[];
  rows: {
    id: number;
    name: string;
    lead_code: string;
    gstin: string | null;
    gst_reg_date: string | null;
    gst_scheme: string | null;
    status: string;
    lines: { return_type: string; cells: GstCell[] }[];
  }[];
  counts: Record<string, Record<string, number>>;
}

export interface ComplianceCell {
  value: string | null;
  source: string;
  extra?: string | null;
  na?: boolean;
  updated_at?: string | null;
  task_id?: number | null;
}

export interface ComplianceRow {
  client_id: number;
  name: string;
  lead_code: string;
  entity_type: string;
  referred_by: string | null;
  group: string | null;
  stage: string;
  assigned_to: number | null;
  assigned_to_name: string | null;
  assigned_intern: number | null;
  assigned_intern_name: string | null;
  itr_preparer: number | null;
  itr_preparer_name: string | null;
  cells: Record<string, ComplianceCell>;
  overall: string | null;
  overall_source: 'auto' | 'manual';
  payment_remarks: string | null;
  senior_remarks: string | null;
  client_remarks: string | null;
  last_followup: { note: string; at: string; user_name: string | null } | null;
}

export interface ComplianceDashboardResponse {
  fy: string;
  rows: ComplianceRow[];
  summary: Record<string, Record<string, number>>;
  items: ComplianceItemDef[];
}

export interface ChannelRecord {
  id: number;
  kind: 'whatsapp' | 'email';
  label: string;
  address: string;
  config: Record<string, unknown>;
  capture_leads: number;
  send_reminders: number;
  active: number;
  last_poll_at: string | null;
  created_at: string;
}

export interface TemplateRecord {
  id: number;
  name: string;
  reminder_type: string;
  channel: 'whatsapp' | 'email';
  subject: string | null;
  body: string;
  wa_template_name: string | null;
  active: number;
}

export interface ReminderRecord {
  id: number;
  client_id: number | null;
  client_name?: string | null;
  lead_code?: string | null;
  lead_id: number | null;
  lead_name?: string | null;
  task_id: number | null;
  reference_no?: string | null;
  channel: 'whatsapp' | 'email';
  channel_id: number | null;
  channel_label?: string | null;
  template_id: number | null;
  template_name?: string | null;
  reminder_type: string | null;
  recipient: string;
  subject: string | null;
  body: string;
  status: 'sent' | 'simulated' | 'failed';
  error: string | null;
  trigger: 'manual' | 'auto';
  user_id: number | null;
  user_name?: string | null;
  sent_at: string;
}
