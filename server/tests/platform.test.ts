// End-to-end: notifications, bulk actions, time tracking, quotations, public API keys, outbound webhooks,
// Razorpay payment links (against a local stub of the Razorpay API), health and system status.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PORT = 5900 + Math.floor(Math.random() * 400);
let HOOK_PORT = 0, RZP_PORT = 0; // assigned by the OS when the stub servers start
const BASE = `http://localhost:${PORT}/api`;
let proc: ChildProcess; let dir: string; let cookie = '';
let hookServer: http.Server; let rzpServer: http.Server;
const received: { headers: http.IncomingHttpHeaders; body: string }[] = [];
let hookFailNext = 0;
const rzpCalls: { method: string; url: string; body: any }[] = [];

async function api(method: string, url: string, body?: unknown, c = cookie, headers: Record<string, string> = {}) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', cookie: c, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : ct.includes('text') ? await r.text() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data: data as any, setCookie: r.headers.get('set-cookie') };
}
const ok = async (method: string, url: string, body?: unknown, c?: string, h?: Record<string, string>) => {
  const r = await api(method, url, body, c, h);
  assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
};
const fails = async (status: number, method: string, url: string, body?: unknown, c?: string, h?: Record<string, string>) => {
  const r = await api(method, url, body, c, h);
  assert.equal(r.status, status, `${method} ${url} expected ${status}, got ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  return r.data;
};
const login = async (email: string, password: string) => (await api('POST', '/auth/login', { email, password }, '')).setCookie!.split(';')[0];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  hookServer = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (hookFailNext > 0) { hookFailNext--; res.writeHead(500).end(); return; }
      received.push({ headers: req.headers, body }); res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((r) => hookServer.listen(0, '127.0.0.1', r));
  HOOK_PORT = (hookServer.address() as any).port;
  let n = 0;
  rzpServer = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : null;
      rzpCalls.push({ method: req.method!, url: req.url!, body: parsed });
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url === '/v1/payment_links') { n++; res.end(JSON.stringify({ id: `plink_${n}`, short_url: `https://rzp.io/i/test${n}`, status: 'created', amount: parsed.amount })); return; }
      if (req.method === 'GET' && req.url?.startsWith('/v1/payment_links/')) { res.end(JSON.stringify({ id: req.url.split('/').pop(), status: 'created', amount: -1 })); return; }
      res.end(JSON.stringify({ status: 'cancelled' }));
    });
  });
  await new Promise<void>((r) => rzpServer.listen(0, '127.0.0.1', r));
  RZP_PORT = (rzpServer.address() as any).port;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-platform-'));
  proc = spawn(process.execPath, [path.resolve(import.meta.dirname, '..', 'index.ts')], {
    env: { ...process.env, PORT: String(PORT), CRM_DATA_DIR: dir, CRM_ADMIN_PASSWORD: 'Admin12345', CRM_ADMIN_EMAIL: 'admin@test.local',
      CRM_DISABLE_SCHEDULER: '1', CRM_RAZORPAY_API: `http://127.0.0.1:${RZP_PORT}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/health'); break; } catch { await wait(200); } }
  cookie = await login('admin@test.local', 'Admin12345');
  await ok('PUT', '/billing/settings', { legal_name: 'Earendil Associates', gstin: '33ABCDE1234F1Z5', state_code: '33', address: 'Chennai' });
});
after(() => { proc?.kill(); hookServer?.close(); rzpServer?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let staffId = 0; let staffCookie = '';
let typeId = 0;

test('notifications on assignment, reassignment and completion; mark read', async () => {
  const meta = await ok('GET', '/meta');
  typeId = meta.taskTypes.find((t: any) => t.name === 'TDS return').id;
  staffId = (await ok('POST', '/users', { name: 'Staff N', email: 'n@test.local', password: 'Staff12345', permissions: ['view_all', 'create', 'edit', 'reassign'] })).user.id;
  staffCookie = await login('n@test.local', 'Staff12345');
  const { id: clientId } = await ok('POST', '/clients', { name: 'Notify Co', entity_type: 'LLP' });
  const t = (await ok('POST', '/tasks', { client_id: clientId, task_type_id: typeId, assignee_id: staffId, reporting_to_id: 1 })).task;
  let n = await ok('GET', '/notifications', undefined, staffCookie);
  assert.equal(n.unread, 1);
  assert.match(n.rows[0].title, /New task: TDS return/);
  await ok('PATCH', `/tasks/${t.id}`, { status: 'Completed' }, staffCookie);
  const adminN = await ok('GET', '/notifications');
  assert.ok(adminN.rows.some((x: any) => /Completed: TDS return/.test(x.title)), 'reporting manager hears about completion');
  assert.ok(!adminN.rows.some((x: any) => /New task/.test(x.title)), 'no notification for your own action');
  await ok('POST', '/notifications/read', {}, staffCookie);
  n = await ok('GET', '/notifications', undefined, staffCookie);
  assert.equal(n.unread, 0);
  const prefs = await ok('GET', '/auth/preferences', undefined, staffCookie);
  assert.equal(prefs.notify_digest, true);
  await ok('PUT', '/auth/preferences', { notify_digest: false }, staffCookie);
  assert.equal((await ok('GET', '/auth/preferences', undefined, staffCookie)).notify_digest, false);
  // home dashboard layout: default null, saved per user, validated, resettable
  assert.equal((await ok('GET', '/auth/dashboard-layout', undefined, staffCookie)).layout, null);
  const layout = [{ id: 'kpis', size: 12, hidden: false }, { id: 'gst', size: 8, hidden: false }, { id: 'fees', size: 4, hidden: true }];
  await ok('PUT', '/auth/dashboard-layout', { layout }, staffCookie);
  assert.deepEqual((await ok('GET', '/auth/dashboard-layout', undefined, staffCookie)).layout, layout);
  assert.equal((await api('PUT', '/auth/dashboard-layout', { layout: [{ id: 'gst', size: 5 }] }, staffCookie)).status, 400);
  assert.equal((await api('PUT', '/auth/dashboard-layout', { layout: [{ id: 'gst', size: 4 }, { id: 'gst', size: 4 }] }, staffCookie)).status, 400);
  await ok('PUT', '/auth/dashboard-layout', { layout: null }, staffCookie);
  assert.equal((await ok('GET', '/auth/dashboard-layout', undefined, staffCookie)).layout, null);
});

test('bulk actions on tasks and clients; time tracking', async () => {
  const { id: clientId } = await ok('POST', '/clients', { name: 'Bulk Co', entity_type: 'LLP' });
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await ok('POST', '/tasks', { client_id: clientId, task_type_id: typeId, assignee_id: 1 })).task.id);
  await fails(400, 'POST', '/tasks/bulk', { ids });
  const r = await ok('POST', '/tasks/bulk', { ids, assignee_id: staffId, due_date: '2027-03-31' });
  assert.equal(r.changed, 3);
  const t = (await ok('GET', `/tasks/${ids[0]}`)).task;
  assert.equal(t.assignee_id, staffId);
  assert.equal(t.due_date, '2027-03-31');
  assert.ok((await ok('GET', `/tasks/${ids[0]}`)).history.some((h: any) => h.note === 'Bulk reassignment'));
  const n = await ok('GET', '/notifications', undefined, staffCookie);
  assert.ok(n.rows.some((x: any) => /3 tasks assigned to you/.test(x.title)), 'one summary notification, not three');
  assert.equal((await ok('POST', '/tasks/bulk', { ids, status: 'Completed' })).changed, 3);
  assert.equal((await ok('GET', `/tasks/${ids[2]}`)).task.status, 'Completed');

  await ok('POST', '/users', { name: 'Viewer', email: 'v@test.local', password: 'Staff12345', permissions: ['view_all'] });
  const vc = await login('v@test.local', 'Staff12345');
  await fails(403, 'POST', '/tasks/bulk', { ids, assignee_id: 1 }, vc);

  const cr = await ok('POST', '/clients/bulk', { ids: [clientId], assigned_to: staffId });
  assert.equal(cr.changed, 1);
  assert.equal((await ok('GET', `/clients/${clientId}`)).client.assigned_to, staffId);

  await fails(400, 'POST', `/tasks/${ids[0]}/time`, { minutes: 0 });
  await fails(400, 'POST', `/tasks/${ids[0]}/time`, { hours: 2, work_date: '2999-01-01' });
  await ok('POST', `/tasks/${ids[0]}/time`, { hours: 1.5, note: 'Reconciliation' });
  const e2 = await ok('POST', `/tasks/${ids[0]}/time`, { minutes: 30, billable: false }, staffCookie);
  const time = await ok('GET', `/tasks/${ids[0]}/time`);
  assert.equal(time.total_minutes, 120);
  assert.equal(time.billable_minutes, 90);
  await fails(403, 'DELETE', `/tasks/${ids[0]}/time/${e2.id}`, undefined, vc);
  const rep = await ok('POST', '/reports/run', { dataset: 'time', group_by: ['staff'], measures: ['hours', 'billable_hours'] });
  assert.equal(rep.totals.m0, 2);
  assert.equal(rep.totals.m1, 1.5);
});

test('quotations: create for a lead and a client, send, accept in portal, create tasks', async () => {
  const lead = await ok('POST', '/leads', { name: 'Quote Lead', email: 'lead@quote.example' });
  const lq = await ok('POST', '/quotes', { lead_id: lead.id, lines: [{ description: 'Private limited incorporation', rate: 15000 }] });
  assert.match(lq.quote.quote_no, /^QT\/\d\d-\d\d\/0001$/);
  assert.equal(lq.quote.total, 17700);
  const sent = await ok('POST', `/quotes/${lq.quote.id}/send`, {});
  assert.equal(sent.status, 'simulated');
  assert.equal((await ok('GET', `/quotes/${lq.quote.id}`)).quote.status, 'Sent');
  await ok('POST', `/quotes/${lq.quote.id}/decision`, { decision: 'Declined', reason: 'Went elsewhere' });
  await fails(400, 'POST', `/quotes/${lq.quote.id}/decision`, { decision: 'Accepted' });

  const { id: clientId } = await ok('POST', '/clients', { name: 'Quote Client Pvt Ltd', entity_type: 'Private Limited', registered_address: 'Chennai', poc_email: 'ravi@quoteclient.example' });
  const meta = await ok('GET', '/meta');
  const aoc = meta.taskTypes.find((t: any) => t.name === 'AOC-4').id;
  const q = await ok('POST', '/quotes', { client_id: clientId, lines: [
    { description: 'AOC-4 filing FY 2025-26', rate: 4500, task_type_id: aoc }, { description: 'Advisory call', rate: 2000 }] });
  await ok('PATCH', `/quotes/${q.quote.id}`, { lines: [{ description: 'AOC-4 filing FY 2025-26', rate: 5000, task_type_id: aoc }, { description: 'Advisory call', rate: 2000 }] });
  assert.equal((await ok('GET', `/quotes/${q.quote.id}`)).quote.subtotal, 7000);
  assert.equal((await api('GET', `/quotes/${q.quote.id}/pdf`)).data.subarray(0, 5).toString(), '%PDF-');
  assert.match((await api('GET', `/quotes/${q.quote.id}/print`)).data, /Quotation/);
  await ok('POST', `/quotes/${q.quote.id}/send`, {});

  // client accepts in the portal
  const inv = await ok('POST', `/clients/${clientId}/portal-users`, { name: 'Ravi', email: 'ravi@quoteclient.example', send_email: false });
  const token = new URL(inv.link).searchParams.get('token');
  const pc = (await api('POST', '/portal/accept-invite', { token, password: 'Portal12345' }, '')).setCookie!.split(';')[0];
  const pq = await ok('GET', '/portal/quotes', undefined, pc);
  assert.deepEqual(pq.rows.map((r: any) => r.id), [q.quote.id]);
  await fails(404, 'POST', `/portal/quotes/${lq.quote.id}/decision`, { decision: 'Accepted' }, pc);
  await ok('POST', `/portal/quotes/${q.quote.id}/decision`, { decision: 'Accepted' }, pc);
  const after = await ok('GET', `/quotes/${q.quote.id}`);
  assert.equal(after.quote.status, 'Accepted');
  assert.match(after.quote.accepted_by, /Ravi \(client portal\)/);
  assert.ok((await ok('GET', '/notifications')).rows.some((x: any) => /accepted by Ravi/.test(x.title)));

  const tk = await ok('POST', `/quotes/${q.quote.id}/tasks`, { assignee_id: staffId });
  assert.equal(tk.tasks.length, 2);
  assert.equal(tk.tasks[0].nature_of_work, 'AOC-4');
  assert.equal(tk.tasks[0].fee_amount, 5000);
  await fails(400, 'POST', `/quotes/${q.quote.id}/tasks`, { assignee_id: staffId });
  const list = await ok('GET', '/quotes');
  assert.equal(list.summary.accepted, 1);
});

test('public API keys: read vs write scope, revocation', async () => {
  const k = await ok('POST', '/integrations/api-keys', { name: 'Zapier', scope: 'read' });
  assert.match(k.key, /^crm_/);
  const H = { Authorization: `Bearer ${k.key}` };
  const clients = await ok('GET', '/clients?limit=5', undefined, '', H);
  assert.ok(Array.isArray(clients.rows));
  await fails(403, 'POST', '/leads', { name: 'API lead', mobile: '9000000001' }, '', H);
  const w = await ok('POST', '/integrations/api-keys', { name: 'Website form', scope: 'write' });
  const lead = await ok('POST', '/leads', { name: 'API lead', mobile: '9000000001' }, '', { Authorization: `Bearer ${w.key}` });
  assert.match(lead.lead_code, /^LD-/);
  await ok('DELETE', `/integrations/api-keys/${k.id}`);
  await fails(401, 'GET', '/clients', undefined, '', H);
  await fails(401, 'GET', '/clients', undefined, '', { Authorization: 'Bearer crm_nope' });
  const keys = await ok('GET', '/integrations/api-keys');
  assert.ok(keys.rows.find((r: any) => r.id === w.id).last_used_at);
  await fails(403, 'GET', '/integrations/api-keys', undefined, staffCookie);
  const docs = await fetch(BASE + '/docs');
  assert.equal(docs.status, 200);
  assert.match(await docs.text(), /X-CRM-Signature/);
});

test('outbound webhooks: signed delivery, filtering, retry after failure', async () => {
  const wh = await ok('POST', '/integrations/webhooks', { url: `http://127.0.0.1:${HOOK_PORT}/hook`, events: ['lead.created', 'invoice.created'] });
  assert.match(wh.secret, /^whsec_/);
  const ping = await ok('POST', `/integrations/webhooks/${wh.id}/test`, {});
  assert.equal(ping.status, 'sent');
  received.length = 0;
  await ok('POST', '/leads', { name: 'Hooked Lead', mobile: '9000000002' });
  await ok('POST', '/clients', { name: 'Not subscribed', entity_type: 'LLP' }); // client.created is not subscribed
  for (let i = 0; i < 20 && received.length < 2; i++) await wait(100);
  const events = received.map((r) => JSON.parse(r.body).event);
  assert.ok(events.includes('lead.created'));
  assert.ok(!events.includes('client.created'));
  const leadHook = received.find((r) => JSON.parse(r.body).event === 'lead.created')!;
  const sig = leadHook.headers['x-crm-signature'] as string, ts = leadHook.headers['x-crm-timestamp'] as string;
  const expected = 'sha256=' + crypto.createHmac('sha256', wh.secret).update(`${ts}.${leadHook.body}`).digest('hex');
  assert.equal(sig, expected, 'signature verifies with the endpoint secret');
  assert.equal(JSON.parse(leadHook.body).data.name, 'Hooked Lead');

  hookFailNext = 1;
  await ok('POST', '/leads', { name: 'Retry Lead', mobile: '9000000003' });
  await wait(500);
  let d = await ok('GET', '/integrations/webhooks/deliveries');
  const failed = d.rows.find((r: any) => r.event === 'lead.created' && r.status === 'pending' && r.attempts === 1);
  assert.ok(failed, 'a failed delivery stays pending for retry');
  const retried = await ok('POST', `/integrations/webhooks/deliveries/${failed.id}/retry`, {});
  assert.equal(retried.status, 'sent');
});

test('Razorpay payment links and webhook: link created, payment recorded once', async () => {
  await fails(400, 'PUT', '/billing/razorpay', { enabled: true, key_id: 'nope', key_secret: 'x' });
  await ok('PUT', '/billing/razorpay', { enabled: true, key_id: 'rzp_test_ABC123', key_secret: 'secret123', webhook_secret: 'hooksecret' });
  const s = await ok('GET', '/billing/razorpay');
  assert.equal(s.configured, true);
  assert.equal(s.key_secret, undefined, 'secret is never returned');
  const { id: clientId } = await ok('POST', '/clients', { name: 'Pay Online Co', entity_type: 'LLP', poc_email: 'pay@online.example' });
  const inv = (await ok('POST', '/billing/invoices', { client_id: clientId, lines: [{ description: 'Advisory', rate: 10000 }] })).invoice;
  const link = await ok('POST', `/billing/invoices/${inv.id}/payment-link`, {});
  assert.match(link.url, /^https:\/\/rzp\.io\//);
  const created = rzpCalls.find((c) => c.url === '/v1/payment_links' && c.method === 'POST')!;
  assert.equal(created.body.amount, 1180000, 'amount in paise');
  assert.equal(created.body.notes.invoice_id, String(inv.id));
  assert.match((await api('GET', `/billing/invoices/${inv.id}/print`)).data, /Pay online/);

  const event = { event: 'payment_link.paid', payload: {
    payment_link: { entity: { id: link.id, notes: { invoice_id: String(inv.id) } } },
    payment: { entity: { id: 'pay_TEST1', amount: 1180000, method: 'upi', created_at: Math.floor(Date.now() / 1000) } } } };
  const raw = JSON.stringify(event);
  const post = (sig: string) => fetch(BASE + '/webhooks/razorpay', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig }, body: raw });
  assert.equal((await post('bad')).status, 400);
  const good = crypto.createHmac('sha256', 'hooksecret').update(raw).digest('hex');
  assert.equal((await post(good)).status, 200);
  assert.equal((await post(good)).status, 200, 'retries from Razorpay are harmless');
  const d = await ok('GET', `/billing/invoices/${inv.id}`);
  assert.equal(d.invoice.status, 'Paid');
  assert.equal(d.payments.length, 1);
  assert.equal(d.payments[0].mode, 'Online (Razorpay)');
  assert.equal(d.payments[0].reference, 'pay_TEST1');
  assert.equal(d.invoice.pay_link_url, null);
});

test('health and system status', async () => {
  const h = await (await fetch(BASE + '/health')).json();
  assert.equal(h.ok, true);
  assert.equal(h.db, 'ok');
  const s = await ok('GET', '/integrations/system');
  assert.ok(s.health.ok);
  assert.equal(typeof s.storage.database_bytes, 'number');
  assert.ok(s.webhooks.sent_24h >= 1);
  assert.ok(Array.isArray(s.errors));
});

test('go-live checklist and backups', async () => {
  let r = await ok('GET', '/integrations/readiness');
  const byKey = (k: string) => r.checks.find((c: any) => c.key === k);
  assert.equal(byKey('demo').done, true);
  assert.equal(byKey('firm').done, true, 'firm details were saved in before()');
  assert.equal(byKey('backups').done, false);
  assert.equal(byKey('email').done, false);
  assert.ok(r.remaining_required >= 3);
  await fails(403, 'GET', '/integrations/readiness', undefined, staffCookie);

  const b = await ok('POST', '/integrations/backups', {});
  assert.match(b.file, /^crm-\d{8}-\d{4}\.db$/);
  const list = await ok('GET', '/integrations/backups');
  assert.equal(list.rows[0].file, b.file);
  const dl = await api('GET', `/integrations/backups/${b.file}`);
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(dl.data).subarray(0, 15).toString(), 'SQLite format 3');
  await fails(404, 'GET', '/integrations/backups/..%2Fcrm.db');
  r = await ok('GET', '/integrations/readiness');
  assert.equal(byKey('backups').done, true);
});
