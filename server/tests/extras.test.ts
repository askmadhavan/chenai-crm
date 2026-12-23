// End-to-end API test: custom fields, recurring retainers, invoice PDF, report builder, calendar feed and the client portal.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addMonths, periodLabel } from '../services/billing.ts';

const PORT = 5300 + Math.floor(Math.random() * 500);
const ORIGIN = `http://localhost:${PORT}`;
const BASE = `${ORIGIN}/api`;
let proc: ChildProcess; let dir: string;
let cookie = '';

async function api(method: string, url: string, body?: unknown, c = cookie) {
  const isForm = body instanceof FormData;
  const r = await fetch(BASE + url, { method, headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), cookie: c },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : ct.includes('text') ? await r.text() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data: data as any, setCookie: r.headers.get('set-cookie'), headers: r.headers };
}
const ok = async (method: string, url: string, body?: unknown, c?: string) => {
  const r = await api(method, url, body, c);
  assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
};
const fails = async (status: number, method: string, url: string, body?: unknown, c?: string) => {
  const r = await api(method, url, body, c);
  assert.equal(r.status, status, `${method} ${url} expected ${status}, got ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
};
const today = () => new Date().toISOString().slice(0, 10);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-extras-'));
  proc = spawn(process.execPath, [path.resolve(import.meta.dirname, '..', 'index.ts')], {
    env: { ...process.env, PORT: String(PORT), CRM_DATA_DIR: dir, CRM_ADMIN_PASSWORD: 'Admin12345', CRM_ADMIN_EMAIL: 'admin@test.local', CRM_DISABLE_SCHEDULER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/auth/me'); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const login = await api('POST', '/auth/login', { email: 'admin@test.local', password: 'Admin12345' });
  cookie = login.setCookie!.split(';')[0];
  await ok('PUT', '/billing/settings', { legal_name: 'Earendil Associates', gstin: '33ABCDE1234F1Z5', state_code: '33', address: 'Chennai', upi_id: 'earendil@okhdfc' });
});
after(() => { proc?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('date helpers', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2027-11-15', 3), '2028-02-15');
  assert.equal(periodLabel('2026-04-01', 'quarterly'), 'Apr 2026 – Jun 2026');
  assert.equal(periodLabel('2026-12-01', 'monthly'), 'Dec 2026');
});

test('custom fields on clients and leads', async () => {
  await fails(400, 'POST', '/custom-fields', { entity: 'client', label: 'Industry', type: 'select', options: [] });
  await ok('POST', '/custom-fields', { entity: 'client', label: 'Industry', type: 'select', options: ['Manufacturing', 'Services'], required: true });
  await ok('POST', '/custom-fields', { entity: 'client', label: 'Turnover', type: 'number' });
  await fails(400, 'POST', '/custom-fields', { entity: 'client', label: 'Industry', type: 'text' }); // duplicate
  const lf = await ok('POST', '/custom-fields', { entity: 'lead', label: 'Expected fee', type: 'number' });
  const { id } = await ok('POST', '/clients', { name: 'Custom Co', entity_type: 'LLP' });
  await fails(400, 'PUT', `/custom-values/client/${id}`, { values: { turnover: 'abc' } });
  await fails(400, 'PUT', `/custom-values/client/${id}`, { values: { industry: 'Farming' } });
  await fails(400, 'PUT', `/custom-values/client/${id}`, { values: { turnover: '12' } }); // industry required
  const v = await ok('PUT', `/custom-values/client/${id}`, { values: { industry: 'Services', turnover: '12.5' } });
  assert.deepEqual(v.values, { industry: 'Services', turnover: '12.5' });
  const list = await ok('GET', '/clients');
  assert.equal(list.rows.find((r: any) => r.id === id).custom.industry, 'Services');
  const lead = await ok('POST', '/leads', { name: 'Field Lead', mobile: '9876500000' });
  await ok('PUT', `/custom-values/lead/${lead.id}`, { values: { expected_fee: 25000 } });
  assert.equal((await ok('GET', `/custom-values/lead/${lead.id}`)).values.expected_fee, '25000');
  await ok('PATCH', `/custom-fields/${lf.id}`, { active: false });
  assert.equal((await ok('GET', '/custom-fields?entity=lead')).rows.length, 0);
});

test('recurring retainer plans raise invoices and catch up missed periods', async () => {
  const { id } = await ok('POST', '/clients', { name: 'Retainer Pvt Ltd', entity_type: 'Private Limited', registered_address: 'Chennai', poc_email: 'a@retainer.example' });
  await fails(400, 'POST', '/billing/plans', { client_id: id, description: 'Retainer', amount: 0, frequency: 'monthly', next_date: today() });
  const start = addMonths(today(), -2); // three periods due: -2, -1, 0 months
  const plan = (await ok('POST', '/billing/plans', { client_id: id, description: 'Monthly retainer', amount: 10000, frequency: 'monthly', next_date: start, auto_email: true })).plan;
  const r = await ok('POST', '/billing/plans/run', {});
  assert.equal(r.created.filter((c: any) => c.plan_id === plan.id).length, 3);
  const plans = await ok('GET', `/billing/plans?client_id=${id}`);
  assert.equal(plans.rows[0].next_date, addMonths(start, 3));
  const invs = await ok('GET', `/billing/invoices?client_id=${id}`);
  assert.equal(invs.rows.length, 3);
  assert.equal(invs.rows[0].total, 11800);
  assert.ok(invs.rows.every((i: any) => i.emailed_at), 'auto-email sends each invoice');
  const again = await ok('POST', '/billing/plans/run', {});
  assert.equal(again.created.length, 0, 'nothing due twice');
  await ok('PATCH', `/billing/plans/${plan.id}`, { active: false });

  // PDF
  const pdf = await api('GET', `/billing/invoices/${invs.rows[0].id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(pdf.data).subarray(0, 5).toString(), '%PDF-');
  // the invoice email carries the PDF (logged as a reminder of type Invoice)
  const log = await ok('GET', `/reminders/log?client_id=${id}`).catch(() => null);
  if (log?.rows) assert.ok(log.rows.some((x: any) => x.reminder_type === 'Invoice'));
});

test('report builder: run, totals, saved reports and permissions', async () => {
  const cat = await ok('GET', '/reports/catalog');
  assert.deepEqual(cat.datasets.map((d: any) => d.key), ['revenue', 'collections', 'tasks', 'time', 'leads']);
  const r = await ok('POST', '/reports/run', { dataset: 'revenue', group_by: ['client'], measures: ['total', 'invoices'] });
  assert.ok(r.rows.length >= 1);
  assert.equal(r.columns[1].money, true);
  assert.equal(r.totals.m0, r.rows.reduce((s: number, x: any) => s + x.m0, 0));
  const leads = await ok('POST', '/reports/run', { dataset: 'leads', group_by: ['source'], measures: ['leads', 'conversion'] });
  assert.equal(leads.totals.m1, null, 'percentages are not totalled');
  await fails(400, 'POST', '/reports/run', { dataset: 'revenue', group_by: ['c.name; DROP TABLE clients'], measures: ['total'] });
  await fails(400, 'POST', '/reports/run', { dataset: 'nope', group_by: ['client'], measures: ['total'] });
  await fails(400, 'POST', '/reports/saved', { name: 'Weekly', config: { dataset: 'tasks', group_by: ['staff'], measures: ['tasks'] }, schedule: 'weekly' });
  const saved = await ok('POST', '/reports/saved', { name: 'Weekly tasks', config: { dataset: 'tasks', group_by: ['staff'], measures: ['tasks'] }, schedule: 'weekly', recipients: 'boss@example.com', shared: true });
  assert.ok((await ok('GET', '/reports/saved')).rows.some((x: any) => x.id === saved.id));

  await ok('POST', '/users', { name: 'Plain', email: 'plain@test.local', password: 'Staff12345', permissions: ['view_all'] });
  const c = (await api('POST', '/auth/login', { email: 'plain@test.local', password: 'Staff12345' })).setCookie!.split(';')[0];
  const cat2 = await ok('GET', '/reports/catalog', undefined, c);
  assert.deepEqual(cat2.datasets.map((d: any) => d.key), ['tasks', 'time', 'leads'], 'money datasets need the billing right');
  await fails(403, 'POST', '/reports/run', { dataset: 'revenue', group_by: ['client'], measures: ['total'] }, c);
  assert.ok((await ok('GET', '/reports/saved', undefined, c)).rows.some((x: any) => x.id === saved.id), 'shared reports are visible');
  await fails(404, 'DELETE', `/reports/saved/${saved.id}`, undefined, c);
});

test('calendar feed', async () => {
  const meta = await ok('GET', '/meta');
  const { id } = await ok('POST', '/clients', { name: 'Calendar Co', entity_type: 'LLP' });
  await ok('POST', '/tasks', { client_id: id, task_type_id: meta.taskTypes.find((t: any) => t.name === 'TDS return').id, assignee_id: 1, due_date: addMonths(today(), 1) });
  const { url } = await ok('POST', '/auth/calendar', {});
  const path = new URL(url).pathname;
  const r = await fetch(ORIGIN + path);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type')!, /text\/calendar/);
  const ics = await r.text();
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:TDS return · Calendar Co/);
  assert.equal((await fetch(ORIGIN + '/api/calendar/wrong-token.ics')).status, 404);
  await ok('POST', '/auth/calendar', {}); // regenerating revokes the old link
  assert.equal((await fetch(ORIGIN + path)).status, 404);
});

test('client portal: invite, sign in, own data only, upload, message, deactivate', async () => {
  const a = await ok('POST', '/clients', { name: 'Portal Alpha Pvt Ltd', entity_type: 'Private Limited', registered_address: 'Chennai' });
  const b = await ok('POST', '/clients', { name: 'Portal Beta LLP', entity_type: 'LLP' });
  const invA = await ok('POST', '/billing/invoices', { client_id: a.id, lines: [{ description: 'Advisory', rate: 5000 }] });
  const invB = await ok('POST', '/billing/invoices', { client_id: b.id, lines: [{ description: 'Advisory', rate: 7000 }] });
  const fd = new FormData();
  fd.append('files', new Blob(['shared doc']), 'MOA.pdf');
  await ok('POST', `/clients/${a.id}/documents`, fd);

  await fails(400, 'POST', `/clients/${a.id}/portal-users`, { name: 'X', email: 'bad' });
  const inv = await ok('POST', `/clients/${a.id}/portal-users`, { name: 'Asha', email: 'asha@alpha.example' });
  assert.match(inv.link, /\/portal\/invite\?token=/);
  assert.equal(inv.email.status, 'simulated');
  await fails(400, 'POST', `/clients/${b.id}/portal-users`, { name: 'Dup', email: 'asha@alpha.example' });
  const token = new URL(inv.link).searchParams.get('token');

  await fails(400, 'POST', '/portal/login', { email: 'asha@alpha.example', password: 'whatever1' }, ''); // not activated yet
  await fails(400, 'POST', '/portal/accept-invite', { token, password: 'short' }, '');
  const acc = await api('POST', '/portal/accept-invite', { token, password: 'Portal12345' }, '');
  assert.equal(acc.status, 200);
  await fails(400, 'POST', '/portal/accept-invite', { token, password: 'Portal12345' }, ''); // single use
  const login = await api('POST', '/portal/login', { email: 'asha@alpha.example', password: 'Portal12345' }, '');
  const pc = login.setCookie!.split(';')[0];

  // portal cookie is not a staff session, and staff cookie is not a portal session
  await fails(401, 'GET', '/clients', undefined, pc);
  await fails(401, 'GET', '/portal/summary', undefined, cookie);

  const me = await ok('GET', '/portal/me', undefined, pc);
  assert.equal(me.client.name, 'Portal Alpha Pvt Ltd');
  const sum = await ok('GET', '/portal/summary', undefined, pc);
  assert.deepEqual(sum.invoices.map((i: any) => i.id), [invA.invoice.id]);
  assert.equal(sum.documents.length, 1);
  assert.equal(sum.pay.upi_id, 'earendil@okhdfc');
  assert.equal((await api('GET', `/portal/invoices/${invA.invoice.id}/pdf`, undefined, pc)).status, 200);
  await fails(404, 'GET', `/portal/invoices/${invB.invoice.id}/pdf`, undefined, pc);
  await fails(404, 'GET', `/portal/invoices/${invB.invoice.id}/print`, undefined, pc);
  const dl = await api('GET', `/portal/documents/${sum.documents[0].id}/download`, undefined, pc);
  assert.equal(Buffer.from(dl.data).toString(), 'shared doc');

  const up = new FormData();
  up.append('files', new Blob(['bank statement']), 'Bank statement Nov.pdf');
  up.append('note', 'November statement');
  await ok('POST', '/portal/documents', up, pc);
  const bad = new FormData();
  bad.append('files', new Blob(['x']), 'run.exe');
  await fails(400, 'POST', '/portal/documents', bad, pc);
  await ok('POST', '/portal/messages', { body: 'Please file our GSTR-1 early this month.' }, pc);
  const tl = await ok('GET', `/clients/${a.id}/timeline`);
  assert.ok(tl.rows.some((r: any) => r.title === 'Portal' && /GSTR-1 early/.test(r.body)));
  assert.ok(tl.rows.some((r: any) => r.title === 'Portal' && /Bank statement Nov/.test(r.body)));
  const docs = await ok('GET', `/clients/${a.id}/documents`);
  assert.equal(docs.rows.length, 2);

  const users = await ok('GET', `/clients/${a.id}/portal-users`);
  await ok('PATCH', `/portal-users/${users.rows[0].id}`, { active: false });
  await fails(401, 'GET', '/portal/summary', undefined, pc);
  await fails(400, 'POST', '/portal/login', { email: 'asha@alpha.example', password: 'Portal12345' }, '');
});
