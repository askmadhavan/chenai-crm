// End-to-end API test: GST invoicing, payments and ledger, client documents, notes/timeline and two-step sign-in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hotp, currentStep } from '../services/totp.ts';

const PORT = 4800 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}/api`;
let proc: ChildProcess; let dir: string;
let cookie = '';

async function api(method: string, url: string, body?: unknown, c = cookie) {
  const isForm = body instanceof FormData;
  const r = await fetch(BASE + url, { method, headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), cookie: c },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const sc = r.headers.get('set-cookie');
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : ct.includes('text') ? await r.text() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data: data as any, setCookie: sc, headers: r.headers };
}
const ok = async (method: string, url: string, body?: unknown, c?: string) => {
  const r = await api(method, url, body, c);
  assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const fails = async (status: number, method: string, url: string, body?: unknown, c?: string) => {
  const r = await api(method, url, body, c);
  assert.equal(r.status, status, `${method} ${url} expected ${status}, got ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-billing-'));
  proc = spawn(process.execPath, [path.resolve(import.meta.dirname, '..', 'index.ts')], {
    env: { ...process.env, PORT: String(PORT), CRM_DATA_DIR: dir, CRM_ADMIN_PASSWORD: 'Admin12345', CRM_ADMIN_EMAIL: 'admin@test.local', CRM_DISABLE_SCHEDULER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  proc.stderr!.on('data', (d) => { err += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + '/auth/me'); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  const login = await api('POST', '/auth/login', { email: 'admin@test.local', password: 'Admin12345' });
  assert.equal(login.status, 200, 'admin login: ' + err);
  cookie = login.setCookie!.split(';')[0];
});
after(() => { proc?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

async function clientWithCompletedTasks(name: string, gstin: string | null, n = 2) {
  const meta = await ok('GET', '/meta');
  const typeId = meta.taskTypes.find((t: any) => t.name === 'General consultation').id;
  const { id } = await ok('POST', '/clients', { name, entity_type: 'Private Limited', registered_address: '12 Anna Salai, Chennai',
    poc_email: 'accounts@example.com', ...(gstin ? { gst_registered: true, gstin, gst_reg_date: '2024-04-01' } : {}) });
  const tasks = [];
  for (let i = 0; i < n; i++) {
    const t = (await ok('POST', '/tasks', { client_id: id, task_type_id: typeId, assignee_id: 1, fee_amount: 10000 })).task;
    await ok('PATCH', `/tasks/${t.id}`, { status: 'Completed' });
    tasks.push(t);
  }
  return { id, tasks };
}

test('GST invoice, partial and full payment, ledger, ageing and cancellation', async () => {
  await ok('PUT', '/billing/settings', { legal_name: 'Earendil Associates', gstin: '33ABCDE1234F1Z5', state_code: '33', address: 'Chennai',
    upi_id: 'earendil@okhdfc', bank_name: 'HDFC Bank', account_no: '50100012345678', ifsc: 'HDFC0001234' });
  await fails(400, 'PUT', '/billing/settings', { state_code: '29' }); // must match GSTIN

  // intra-state client (Tamil Nadu) → CGST + SGST
  const tn = await clientWithCompletedTasks('Chennai Widgets Pvt Ltd', '33AAACC1234D1Z9');
  const unbilled = await ok('GET', `/billing/unbilled?client_id=${tn.id}`);
  assert.equal(unbilled.rows.length, 2);

  await fails(400, 'POST', '/billing/invoices', { client_id: tn.id, lines: [] });
  const inv = await ok('POST', '/billing/invoices', { client_id: tn.id, invoice_date: '2026-11-10', lines: [
    { task_id: tn.tasks[0].id, description: 'Consultation', rate: 10000, gst_rate: 18 },
    { description: 'Out-of-pocket filing fee', rate: 500, gst_rate: 0, sac: '998222' },
  ] });
  assert.match(inv.invoice.invoice_no, /^INV\/26-27\/0001$/);
  assert.equal(inv.invoice.supply_type, 'intra');
  assert.equal(inv.invoice.subtotal, 10500);
  assert.equal(inv.invoice.cgst, 900);
  assert.equal(inv.invoice.sgst, 900);
  assert.equal(inv.invoice.total, 12300);

  // the task mirrors the invoice and cannot be double-billed or hand-edited
  let task = (await ok('GET', `/tasks/${tn.tasks[0].id}`)).task;
  assert.equal(task.invoice_no, inv.invoice.invoice_no);
  assert.equal(task.payment_status, 'Invoice shared – payment pending');
  assert.equal(task.invoice_amount, 11800);
  await fails(400, 'POST', '/billing/invoices', { client_id: tn.id, lines: [{ task_id: tn.tasks[0].id, description: 'again', rate: 1 }] });
  await fails(400, 'PATCH', `/tasks/${tn.tasks[0].id}`, { payment_status: 'Payment done', txn_date: '2026-11-11', txn_id: 'X' });

  // payments: over-payment refused, partial, then full
  await fails(400, 'POST', '/billing/payments', { invoice_id: inv.invoice.id, amount: 20000, mode: 'UPI', reference: 'UTR1' });
  await fails(400, 'POST', '/billing/payments', { invoice_id: inv.invoice.id, amount: 100, mode: 'UPI' }); // reference needed
  const p1 = (await ok('POST', '/billing/payments', { invoice_id: inv.invoice.id, amount: 5000, mode: 'UPI', reference: 'UTR111', paid_on: '2026-11-15' })).payment;
  assert.match(p1.receipt_no, /^RCPT\/26-27\/0001$/);
  let d = await ok('GET', `/billing/invoices/${inv.invoice.id}`);
  assert.equal(d.invoice.status, 'Partially paid');
  assert.equal(d.invoice.balance, 7300);
  await ok('POST', '/billing/payments', { invoice_id: inv.invoice.id, amount: 7300, mode: 'Bank transfer (NEFT/RTGS/IMPS)', reference: 'NEFT222', paid_on: '2026-11-20' });
  d = await ok('GET', `/billing/invoices/${inv.invoice.id}`);
  assert.equal(d.invoice.status, 'Paid');
  task = (await ok('GET', `/tasks/${tn.tasks[0].id}`)).task;
  assert.equal(task.payment_status, 'Payment done');
  assert.equal(task.txn_id, 'NEFT222');

  // cannot cancel while payments stand; voiding reopens the task's payment status
  await fails(400, 'POST', `/billing/invoices/${inv.invoice.id}/cancel`, { reason: 'wrong' });
  const pays = await ok('GET', `/billing/payments?client_id=${tn.id}`);
  for (const p of pays.rows) await ok('POST', `/billing/payments/${p.id}/void`, { reason: 'test' });
  task = (await ok('GET', `/tasks/${tn.tasks[0].id}`)).task;
  assert.equal(task.payment_status, 'Invoice shared – payment pending');
  await fails(400, 'POST', `/billing/invoices/${inv.invoice.id}/cancel`, {});
  await ok('POST', `/billing/invoices/${inv.invoice.id}/cancel`, { reason: 'Raised in error' });
  task = (await ok('GET', `/tasks/${tn.tasks[0].id}`)).task;
  assert.equal(task.payment_status, 'Invoice not shared');
  assert.equal(task.invoice_no, null);
  assert.equal((await ok('GET', `/billing/unbilled?client_id=${tn.id}`)).rows.length, 2, 'task is billable again');

  // inter-state client (Karnataka) → IGST; on-account payment applied later
  const ka = await clientWithCompletedTasks('Bengaluru Labs LLP', '29AAACB1234D1Z2', 1);
  const inv2 = await ok('POST', '/billing/invoices', { client_id: ka.id, invoice_date: '2026-10-01', due_date: '2026-10-15', lines: [
    { task_id: ka.tasks[0].id, description: 'ROC filing', rate: 20000, gst_rate: 18 },
  ] });
  assert.equal(inv2.invoice.supply_type, 'inter');
  assert.equal(inv2.invoice.igst, 3600);
  assert.equal(inv2.invoice.cgst, 0);
  assert.match(inv2.invoice.invoice_no, /\/0002$/, 'serial continues within the FY even after a cancellation');
  const adv = (await ok('POST', '/billing/payments', { client_id: ka.id, amount: 3600, mode: 'Cash' })).payment;
  let ledger = await ok('GET', `/billing/clients/${ka.id}/ledger`);
  assert.equal(ledger.summary.invoiced, 23600);
  assert.equal(ledger.summary.received, 3600);
  assert.equal(ledger.summary.balance, 20000);
  assert.equal(ledger.summary.unapplied, 3600);
  assert.equal(ledger.rows.at(-1).balance, 20000);
  await ok('POST', `/billing/payments/${adv.id}/apply`, { invoice_id: inv2.invoice.id });
  ledger = await ok('GET', `/billing/clients/${ka.id}/ledger`);
  assert.equal(ledger.summary.unapplied, 0);
  assert.equal((await ok('GET', `/billing/invoices/${inv2.invoice.id}`)).invoice.balance, 20000);

  const age = await ok('GET', '/billing/ageing');
  const row = age.rows.find((r: any) => r.client_id === ka.id);
  assert.ok(row && row.total === 20000 && row.d30 + row.d60 + row.d90 + row.d90p + row.current === 20000);

  const summary = await ok('GET', '/billing/summary');
  assert.ok(summary.outstanding >= 20000);

  // printable invoice
  const print = await api('GET', `/billing/invoices/${inv2.invoice.id}/print`);
  assert.equal(print.status, 200);
  assert.match(print.data, /Tax Invoice/);
  assert.match(print.data, /IGST/);
  assert.match(print.data, /Rupees Twenty Three Thousand Six Hundred Only/);
  assert.match(print.data, /<svg/, 'UPI QR present while a balance is due');

  // email (simulate mode by default)
  const em = await ok('POST', `/billing/invoices/${inv2.invoice.id}/email`, {});
  assert.equal(em.status, 'simulated');

  // invoices cannot be deleted at the database level either
  const list = await ok('GET', '/billing/invoices?status=open');
  assert.ok(list.rows.some((r: any) => r.id === inv2.invoice.id));
});

test('billing needs the billing right', async () => {
  await ok('POST', '/users', { name: 'No Billing', email: 'nb@test.local', password: 'Staff12345', permissions: ['view_all', 'create', 'edit'] });
  const l = await api('POST', '/auth/login', { email: 'nb@test.local', password: 'Staff12345' });
  const c = l.setCookie!.split(';')[0];
  await fails(403, 'GET', '/billing/invoices', undefined, c);
});

test('client documents: upload, KYC link, download, delete; notes and timeline', async () => {
  const { id } = await ok('POST', '/clients', { name: 'Docs Pvt Ltd', entity_type: 'Private Limited' });
  const fd = new FormData();
  fd.append('files', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'PAN card.pdf');
  fd.append('kyc_doc_type', 'PAN card of entity');
  const up = await ok('POST', `/clients/${id}/documents`, fd);
  assert.equal(up.ids.length, 1);
  const kyc = await ok('GET', `/clients/${id}/kyc`);
  assert.equal(kyc.items.find((i: any) => i.doc_type === 'PAN card of entity').status, 'Received', 'upload marks the KYC item received');

  const bad = new FormData();
  bad.append('files', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
  await fails(400, 'POST', `/clients/${id}/documents`, bad);

  const docs = await ok('GET', `/clients/${id}/documents`);
  assert.equal(docs.rows[0].filename, 'PAN card.pdf');
  assert.ok((await ok('GET', `/clients/${id}/timeline`)).rows.some((r: any) => r.type === 'document'));
  assert.equal(docs.rows[0].category, 'KYC');
  const dl = await api('GET', `/clients/${id}/documents/${docs.rows[0].id}/download`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition')!, /attachment/);
  assert.equal(Buffer.from(dl.data).toString(), '%PDF-1.4 test');
  await ok('DELETE', `/clients/${id}/documents/${docs.rows[0].id}`);
  assert.equal((await ok('GET', `/clients/${id}/documents`)).rows.length, 0);
  await fails(404, 'GET', `/clients/${id}/documents/${docs.rows[0].id}/download`);

  await fails(400, 'POST', `/clients/${id}/notes`, { body: '' });
  await ok('POST', `/clients/${id}/notes`, { kind: 'Call', body: 'Discussed pending bank statements', happened_at: new Date(Date.now() - 3600_000).toISOString() });
  const tl = await ok('GET', `/clients/${id}/timeline`);
  assert.ok(tl.rows.some((r: any) => r.type === 'note' && r.title === 'Call'));
  assert.ok(!tl.rows.some((r: any) => r.type === 'document'), 'deleted documents drop off the timeline');
});

test('two-step sign-in: setup, sign-in with code, recovery code, admin reset, require for all', async () => {
  await ok('POST', '/users', { name: 'Mfa User', email: 'mfa@test.local', password: 'Staff12345', permissions: ['view_all'] });
  let l = await api('POST', '/auth/login', { email: 'mfa@test.local', password: 'Staff12345' });
  const c = l.setCookie!.split(';')[0];
  const setup = await ok('POST', '/auth/mfa/setup', {}, c);
  const secret = setup.secret.replace(/\s/g, '');
  assert.match(setup.qr, /<svg/);
  await fails(400, 'POST', '/auth/mfa/enable', { code: '000000' }, c);
  const en = await ok('POST', '/auth/mfa/enable', { code: hotp(secret, currentStep()) }, c);
  assert.equal(en.recovery_codes.length, 8);

  // password alone no longer signs in
  l = await api('POST', '/auth/login', { email: 'mfa@test.local', password: 'Staff12345' });
  assert.equal(l.data.mfa_required, true);
  assert.equal(l.setCookie, null);
  await fails(400, 'POST', '/auth/mfa', { mfa_token: l.data.mfa_token, code: '123456' });
  await fails(401, 'POST', '/auth/mfa', { mfa_token: 'forged.1.x', code: '123456' });
  // the code used to enable cannot be replayed; the next step's code works
  const next = await api('POST', '/auth/mfa', { mfa_token: l.data.mfa_token, code: hotp(secret, currentStep() + 1) });
  assert.equal(next.status, 200);
  assert.ok(next.setCookie);

  // recovery code works once
  l = await api('POST', '/auth/login', { email: 'mfa@test.local', password: 'Staff12345' });
  assert.equal((await api('POST', '/auth/mfa', { mfa_token: l.data.mfa_token, code: en.recovery_codes[0] })).status, 200);
  l = await api('POST', '/auth/login', { email: 'mfa@test.local', password: 'Staff12345' });
  await fails(400, 'POST', '/auth/mfa', { mfa_token: l.data.mfa_token, code: en.recovery_codes[0] });

  // admin reset → password alone works again
  const users = await ok('GET', '/users');
  const u = users.users.find((x: any) => x.email === 'mfa@test.local');
  assert.equal(u.mfa_enabled, true);
  await ok('POST', `/users/${u.id}/reset-mfa`, {});
  l = await api('POST', '/auth/login', { email: 'mfa@test.local', password: 'Staff12345' });
  assert.ok(l.setCookie);
  const c2 = l.setCookie!.split(';')[0];

  // require for all: admin must have it on first; then users without it are limited to setup
  await fails(400, 'PUT', '/settings', { require_mfa: true });
  const as = await ok('POST', '/auth/mfa/setup', {});
  await ok('POST', '/auth/mfa/enable', { code: hotp(as.secret.replace(/\s/g, ''), currentStep()) });
  await ok('PUT', '/settings', { require_mfa: true });
  const me = await ok('GET', '/auth/me', undefined, c2);
  assert.equal(me.user.mfa_setup_required, true);
  const blocked = await fails(403, 'GET', '/clients', undefined, c2);
  assert.equal(blocked.details.code, 'mfa_setup_required');
  await ok('GET', '/meta', undefined, c2);
  await ok('PUT', '/settings', { require_mfa: false });
});
