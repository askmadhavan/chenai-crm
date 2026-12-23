// Single source of truth for every dropdown / status list in the requirement spec.
// The client fetches these via GET /api/meta so the UI never hardcodes values.

export const ENTITY_TYPES = [
  'Individual', 'Proprietorship', 'Trust', 'One Person Company', 'Section 8 Company',
  'Partnership', 'LLP', 'Private Limited', 'Public Limited', 'AOP',
] as const;

export const COMPANY_TYPES = ['One Person Company', 'Section 8 Company', 'Private Limited', 'Public Limited'];
export const isCompany = (t?: string | null) => !!t && COMPANY_TYPES.includes(t);
export const isLLP = (t?: string | null) => t === 'LLP';

// 5.2 task / assignment status
export const TASK_STATUSES = [
  'Pending', 'Docs not received', 'Amount not received',
  'Confirmation pending from client', 'Senior approval pending', 'Completed',
] as const;

// 5.4 payment status (only active once the task is Completed)
export const PAYMENT_STATUSES = ['Invoice not shared', 'Invoice shared – payment pending', 'Payment done'] as const;

export const LEAD_STATUSES = ['New', 'Assigned', 'Converted', 'Dropped'] as const;
export const LEAD_SOURCES = ['Manual', 'WhatsApp', 'Email'] as const;
export const DEFAULT_REFERRAL_SOURCES = ['Existing client', 'Google search', 'Startup TN', 'Other'];

// 7.1 company registration tracker
export const REG_STEP_STATUSES = ['Pending', 'Completed', 'Docs not received'] as const;
export const REG_STEPS = [
  { key: 'overall', label: 'Overall status' },
  { key: 'dsc', label: 'DSC status' },
  { key: 'name_reservation', label: 'Name reservation' },
  { key: 'mca_login', label: 'MCA login creation' },
  { key: 'dsc_associated', label: 'DSC associated' },
  { key: 'it_login', label: 'Income tax login creation' },
] as const;

// 7.3 GST
export const GST_STATUSES = ['Filed', 'Not filed', 'Tax payment pending'] as const;
export const GST_NATURES = ['Nil', 'Regular'] as const;
export const GST_RETURN_TYPES = ['GSTR-1', 'GSTR-3B', 'CMP-08', 'GSTR-4', 'GSTR-9', 'GSTR-9C', 'IFF'] as const;

// 7.4 compliance tracker items. `applies` decides entity-aware columns.
// Spec pairs columns as "AOC-4 / Form 11, MGT-7A / Form 8": LLPs show Form 11 in the AOC-4 column and Form 8 in MGT-7A.
export type Applies = 'all' | 'company' | 'llp' | 'company_or_llp';
export interface ComplianceItem {
  key: string; label: string; group: string; values: string[];
  applies: Applies; done: string[]; // values that count as "filed/complete" for overall status
  llpLabel?: string; kind?: 'status' | 'text';
}

export const COMPLIANCE_ITEMS: ComplianceItem[] = [
  { key: 'annual_fee', label: 'Annual fee', group: 'Annual compliance fee', applies: 'all',
    values: ['Quotation not raised', 'No payment', 'Partial payment done', 'Full payment done'], done: [] },
  { key: 'kyc', label: 'KYC', group: 'KYC', applies: 'all', values: ['Pending', 'Partial', 'Completed'], done: [] },
  { key: 'prev_roc', label: 'Prev ROC', group: 'Previous year', applies: 'company_or_llp',
    values: ['Filed', 'Not filed', 'Last filed in earlier year'], done: [] },
  { key: 'prev_itr', label: 'Prev ITR', group: 'Previous year', applies: 'all',
    values: ['Filed', 'Not filed', 'Last filed in earlier year'], done: [] },
  { key: 'adt1', label: 'First ADT-1', group: 'Post-incorporation', applies: 'company',
    values: ['Filed', 'Not filed', 'Outside auditor'], done: ['Filed', 'Outside auditor'] },
  { key: 'inc20a', label: 'INC-20A', group: 'Post-incorporation', applies: 'company',
    values: ['Bank a/c not opened', 'Only photo collected', 'Only bank statement collected', 'Both documents collected',
      'DSC pending', 'Filed', 'Not needed', 'Closure'], done: ['Filed', 'Not needed', 'Closure'] },
  { key: 'dpt3', label: 'DPT-3', group: 'Post-incorporation', applies: 'company',
    values: ['Need to file', 'Filed', 'Not needed'], done: ['Filed', 'Not needed'] },
  { key: 'fs_docs', label: 'Docs for FS', group: 'Financial statements', applies: 'all',
    values: ['Docs pending', 'Partial docs collected', 'Docs collected', 'Accounting done', 'CompuTax done'],
    done: ['Accounting done', 'CompuTax done'] },
  { key: 'board_report', label: 'Board report', group: 'Financial statements', applies: 'company',
    values: ['Pending', 'Done'], done: ['Done'] },
  { key: 'auditor_report', label: 'Auditor report', group: 'Financial statements', applies: 'company_or_llp',
    values: ['Pending', 'Done'], done: ['Done'] },
  { key: 'fs_status', label: 'FS status', group: 'Financial statements', applies: 'all',
    values: ['FS sent to client', 'FS approved by client', 'Need to revise', 'Signed by client'],
    done: ['FS approved by client', 'Signed by client'] },
  { key: 'itr', label: 'ITR', group: 'Annual filings', applies: 'all',
    values: ['JSON done', 'Original return', 'Nil filed', 'Filed by last financials'],
    done: ['Original return', 'Nil filed', 'Filed by last financials'] },
  { key: 'adt1_agm', label: 'ADT-1 in AGM', group: 'Annual filings', applies: 'company',
    values: ['DSC pending', 'Filed', 'Not needed'], done: ['Filed', 'Not needed'] },
  { key: 'aoc4', label: 'AOC-4', llpLabel: 'Form 11', group: 'Annual filings', applies: 'company_or_llp',
    values: ['DSC pending', 'Filed'], done: ['Filed'] },
  { key: 'mgt7a', label: 'MGT-7A', llpLabel: 'Form 8', group: 'Annual filings', applies: 'company_or_llp',
    values: ['DSC pending', 'Filed'], done: ['Filed'] },
];

export const OVERALL_STATUSES = ['Pending', 'Ready to file', 'ITR only pending', 'Completed'] as const;
export const CLIENT_STAGES = ['1st year', '15 month', '2nd year', 'Incorporated after FY', 'Client left'] as const;

export const itemApplies = (item: { applies: Applies }, entityType?: string | null) => {
  switch (item.applies) {
    case 'all': return true;
    case 'company': return isCompany(entityType);
    case 'llp': return isLLP(entityType);
    case 'company_or_llp': return isCompany(entityType) || isLLP(entityType);
  }
};

// Nature-of-work catalogue. `auto` describes what completing such a task does (section 8 automation rules).
// kind: compliance → sets compliance item for the task's FY; gst → sets GST return for the task's month;
// registration → sets a 7.1 step; client → updates client master fields.
export interface TaskTypeSeed {
  name: string; category: string;
  auto?: { kind: 'compliance' | 'gst' | 'registration'; target: string; value?: string };
  clientFlags?: string[]; // e.g. inc20a, auditor
}
export const DEFAULT_TASK_TYPES: TaskTypeSeed[] = [
  { name: 'Company incorporation', category: 'Registration', auto: { kind: 'registration', target: 'overall', value: 'Completed' } },
  { name: 'DSC application', category: 'Registration', auto: { kind: 'registration', target: 'dsc', value: 'Completed' } },
  { name: 'Name reservation (RUN / SPICe+ Part A)', category: 'Registration', auto: { kind: 'registration', target: 'name_reservation', value: 'Completed' } },
  { name: 'MCA login creation', category: 'Registration', auto: { kind: 'registration', target: 'mca_login', value: 'Completed' } },
  { name: 'DSC association', category: 'Registration', auto: { kind: 'registration', target: 'dsc_associated', value: 'Completed' } },
  { name: 'Income tax login creation', category: 'Registration', auto: { kind: 'registration', target: 'it_login', value: 'Completed' } },
  { name: 'GST registration', category: 'Registration' },
  { name: 'LLP incorporation', category: 'Registration', auto: { kind: 'registration', target: 'overall', value: 'Completed' } },
  { name: 'INC-20A', category: 'ROC', auto: { kind: 'compliance', target: 'inc20a', value: 'Filed' }, clientFlags: ['inc20a'] },
  { name: 'Auditor appointment (ADT-1)', category: 'ROC', auto: { kind: 'compliance', target: 'adt1', value: 'Filed' }, clientFlags: ['auditor'] },
  { name: 'ADT-1 in AGM', category: 'ROC', auto: { kind: 'compliance', target: 'adt1_agm', value: 'Filed' }, clientFlags: ['auditor'] },
  { name: 'DPT-3', category: 'ROC', auto: { kind: 'compliance', target: 'dpt3', value: 'Filed' } },
  { name: 'AOC-4', category: 'ROC', auto: { kind: 'compliance', target: 'aoc4', value: 'Filed' } },
  { name: 'MGT-7A', category: 'ROC', auto: { kind: 'compliance', target: 'mgt7a', value: 'Filed' } },
  { name: 'Form 11 (LLP)', category: 'ROC', auto: { kind: 'compliance', target: 'aoc4', value: 'Filed' } },
  { name: 'Form 8 (LLP)', category: 'ROC', auto: { kind: 'compliance', target: 'mgt7a', value: 'Filed' } },
  { name: 'Accounting', category: 'Accounts', auto: { kind: 'compliance', target: 'fs_docs', value: 'Accounting done' } },
  { name: 'CompuTax entry', category: 'Accounts', auto: { kind: 'compliance', target: 'fs_docs', value: 'CompuTax done' } },
  { name: 'Board report', category: 'Accounts', auto: { kind: 'compliance', target: 'board_report', value: 'Done' } },
  { name: 'Auditor report', category: 'Accounts', auto: { kind: 'compliance', target: 'auditor_report', value: 'Done' } },
  { name: 'Financial statements', category: 'Accounts', auto: { kind: 'compliance', target: 'fs_status', value: 'FS sent to client' } },
  { name: 'Income tax return (ITR)', category: 'Income tax', auto: { kind: 'compliance', target: 'itr', value: 'Original return' } },
  { name: 'GSTR-1', category: 'GST', auto: { kind: 'gst', target: 'GSTR-1', value: 'Filed' } },
  { name: 'GSTR-3B', category: 'GST', auto: { kind: 'gst', target: 'GSTR-3B', value: 'Filed' } },
  { name: 'CMP-08', category: 'GST', auto: { kind: 'gst', target: 'CMP-08', value: 'Filed' } },
  { name: 'GSTR-4', category: 'GST', auto: { kind: 'gst', target: 'GSTR-4', value: 'Filed' } },
  { name: 'GSTR-9 annual return', category: 'GST', auto: { kind: 'gst', target: 'GSTR-9', value: 'Filed' } },
  { name: 'TDS return', category: 'Income tax' },
  { name: 'Trademark', category: 'Other' },
  { name: 'General consultation', category: 'Other' },
];

// Rights individually controlled by admin (section 4).
export const PERMISSIONS = [
  { key: 'view_all', label: 'View all clients, leads & tasks', hint: 'Without this a user sees only work assigned to them or reporting to them.' },
  { key: 'create', label: 'Create leads, clients & tasks' },
  { key: 'edit', label: 'Edit records' },
  { key: 'reassign', label: 'Reassign tasks & leads' },
  { key: 'delete', label: 'Delete / drop records' },
  { key: 'view_sensitive', label: 'Reveal portal logins (MCA, income tax, GST)', hint: 'Every reveal is written to the audit log.' },
  { key: 'edit_sensitive', label: 'Edit portal logins' },
  { key: 'billing', label: 'Update payment / invoice status' },
  { key: 'send_reminders', label: 'Send WhatsApp / email reminders' },
  { key: 'export', label: 'Export to Excel' },
  { key: 'import', label: 'Import data' },
] as const;
export type PermissionKey = typeof PERMISSIONS[number]['key'];
export const DEFAULT_USER_PERMISSIONS: PermissionKey[] = ['view_all', 'create', 'edit', 'billing', 'send_reminders', 'export'];

export const MAX_ADMINS = 2;
export const MAX_USERS = 20;

export const REMINDER_TYPES = ['Pending documents', 'Payment due', 'Upcoming filing due date', 'Task follow-up', 'DSC expiry', 'Invoice', 'General'] as const;

// Free-text → standard value mapping for migration of Compliance_Dash_board.xlsx (spec 7.4 "Fixed dropdowns").
export const STATUS_SYNONYMS: Record<string, string> = {
  'done': 'Done', 'not need': 'Not needed', 'not required': 'Not needed', 'na': 'Not needed', 'n/a': 'Not needed',
  'docs collected': 'Docs collected', 'documents collected': 'Docs collected', 'partial docs': 'Partial docs collected',
  'partially collected': 'Partial docs collected', 'docs pending': 'Docs pending', 'pending docs': 'Docs pending',
  'filed': 'Filed', 'file': 'Filed', 'completed': 'Filed', 'not filed': 'Not filed', 'yet to file': 'Not filed',
  'need to file': 'Need to file', 'dsc pending': 'DSC pending', 'outside auditor': 'Outside auditor',
  'full payment': 'Full payment done', 'full payment done': 'Full payment done', 'paid': 'Full payment done',
  'partial payment': 'Partial payment done', 'no payment': 'No payment', 'not paid': 'No payment',
  'quotation not raised': 'Quotation not raised', 'json done': 'JSON done', 'original return': 'Original return',
  'nil filed': 'Nil filed', 'nil': 'Nil filed', 'signed by client': 'Signed by client', 'signed': 'Signed by client',
  'fs sent to client': 'FS sent to client', 'fs sent': 'FS sent to client', 'fs approved': 'FS approved by client',
  'need to revise': 'Need to revise', 'accounting done': 'Accounting done', 'computax done': 'CompuTax done',
  'bank a/c not opened': 'Bank a/c not opened', 'bank account not opened': 'Bank a/c not opened',
  'only photo collected': 'Only photo collected', 'only bank statement collected': 'Only bank statement collected',
  'both documents collected': 'Both documents collected', 'closure': 'Closure', 'closed': 'Closure',
};

// KYC record (7.4 "Linked from the KYC record"). Which documents are required depends on the entity type.
export const KYC_DOC_STATUSES = ['Pending', 'Received', 'Verified', 'Not applicable'] as const;
export const KYC_RECEIVED = ['Received', 'Verified'];
export function kycEntityDocs(entityType: string | null | undefined, gstRegistered: boolean): string[] {
  const t = entityType || '';
  const personal = t === 'Individual' || t === 'Proprietorship';
  const docs: string[] = [];
  if (personal) docs.push('PAN card', 'Aadhaar', 'Photograph', 'Address proof');
  else docs.push('PAN card of entity');
  if (isCompany(t)) docs.push('Certificate of incorporation', 'MOA & AOA');
  if (isLLP(t)) docs.push('Certificate of incorporation', 'LLP agreement');
  if (t === 'Partnership') docs.push('Partnership deed');
  if (t === 'Trust') docs.push('Trust deed');
  if (t === 'AOP') docs.push('AOP agreement / deed');
  if (!personal) docs.push('Registered office address proof');
  if (gstRegistered) docs.push('GST registration certificate');
  docs.push('Bank statement / cancelled cheque');
  return docs;
}
export const KYC_DIRECTOR_DOCS = ['PAN card', 'Aadhaar', 'Photograph', 'Address proof'];

// ---------- billing ----------
// GST state codes (place of supply). Intra-state supply → CGST + SGST; inter-state → IGST.
export const GST_STATES: { code: string; name: string }[] = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
  ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'],
  ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['97', 'Other Territory'],
].map(([code, name]) => ({ code, name }));
export const stateName = (code?: string | null) => GST_STATES.find((s) => s.code === code)?.name ?? '';

export const INVOICE_STATUSES = ['Issued', 'Partially paid', 'Paid', 'Cancelled'] as const;
export const PAYMENT_MODES = ['UPI', 'Bank transfer (NEFT/RTGS/IMPS)', 'Cheque', 'Cash', 'Card', 'Online (Razorpay)', 'Other'] as const;
export const GST_RATES = [0, 5, 12, 18, 28] as const;
// SAC 9982: legal and accounting services. 998221 financial auditing, 998222 accounting & bookkeeping, 998231 corporate tax consulting.
export const DEFAULT_SAC = '998222';

// ---------- documents & notes ----------
export const DOCUMENT_CATEGORIES = ['KYC', 'Incorporation', 'GST', 'Income tax', 'ROC filing', 'Financial statements', 'Agreements', 'Invoices & receipts', 'Other'] as const;
export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export const NOTE_KINDS = ['Note', 'Call', 'Meeting'] as const;
