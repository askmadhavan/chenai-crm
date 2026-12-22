// End-to-end API test of the requirement spec's flows against a throwaway database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}/api`;
let proc: ChildProcess; let dir: string;
let cookie = '';

async function api(method: string, url: string, body?: unknown, c = cookie) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', cookie: c }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie');
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.arrayBuffer();
  return { status: r.status, data: data as any, setCookie: sc };
}
const ok = async (method: string, url: string, body?: unknown, c?: string) => {
  const r = await api(method, url, body, c);
  assert.ok(r.status < 300, `${method} ${url} → ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-test-'));
  proc = spawn(process.execPath, [path.resolve(import.meta.dirname, '..', 'index.ts')], {
    env: { ...process.env, PORT: String(PORT), CRM_DATA_DIR: dir, CRM_ADMIN_PASSWORD: 'Admin12345', CRM_ADMIN_EMAIL: 'admin@test.local', CRM_DISABLE_SCHEDULER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  proc.stderr!.on('data', (d) => { err += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + '/auth/me'); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('server did not start: ' + err);
});
after(() => { proc?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('full lead-to-payment flow with automation', async () => {
  const login = await api('POST', '/auth/login', { email: 'admin@test.local', password: 'Admin12345' });
  assert.equal(login.status, 200);
  cookie = login.setCookie!.split(';')[0];
  const meta = await ok('GET', '/meta');
  const tt = (name: string) => meta.taskTypes.find((t: any) => t.name === name).id;

  // users & limits
  const staff = await ok('POST', '/users', { name: 'Staff A', email: 'a@test.local', password: 'Staff12345', permissions: ['create', 'edit'] });
  await ok('POST', '/users', { name: 'Second Admin', email: 'b@test.local', password: 'Admin12345', role: 'admin' });
  const third = await api('POST', '/users', { name: 'Third Admin', email: 'c@test.local', password: 'Admin12345', role: 'admin' });
  assert.equal(third.status, 400, 'only 2 admins allowed');

  // 5.1 lead with auto code
  const lead = await ok('POST', '/leads', { name: 'Ravi Kumar', mobile: '9876543210', service_required: 'Pvt Ltd incorporation', referred_by: 'Startup TN' });
  assert.match(lead.lead_code, /^LD-\d{4}-0001$/);
  const lead2 = await ok('POST', '/leads', { name: 'Meena', email: 'meena@example.com' });
  assert.match(lead2.lead_code, /-0002$/);
  const edit = await api('PATCH', `/leads/${lead.id}`, { lead_code: 'LD-0000-9999' });
  assert.equal(edit.status, 400, 'lead code is immutable');

  // 5.2 assignment → registration task
  const a = await ok('POST', `/leads/${lead.id}/assign`, { task_type_id: tt('DSC application'), assignee_id: staff.user.id, advance_paid: true, advance_amount: 5000 });
  assert.equal(a.task.status, 'Pending');
  assert.equal(a.task.lead_code, lead.lead_code);
  await ok('PATCH', `/tasks/${a.task.id}`, { status: 'Completed' });
  const t1 = (await ok('GET', `/tasks/${a.task.id}`)).task;
  assert.equal(t1.payment_status, 'Invoice not shared', 'payment status auto-activates');
  let regs = await ok('GET', '/dashboards/registrations');
  assert.equal(regs.rows[0].dsc, 'Completed');
  assert.equal(regs.rows[0].lead_code, lead.lead_code);

  // payment status gating
  const pd = await api('PATCH', `/tasks/${a.task.id}`, { payment_status: 'Payment done' });
  assert.equal(pd.status, 400, 'needs txn date + id');
  await ok('PATCH', `/tasks/${a.task.id}`, { payment_status: 'Payment done', txn_date: '2026-11-20', txn_id: 'UTR123' });

  // 5.3 convert lead to entity (keeps code), twice → both entities show same code
  const conv = await ok('POST', `/leads/${lead.id}/convert`, { name: 'Ravi Tech Private Limited', entity_type: 'Private Limited', incorporation_date: '2026-05-10', pan: 'AABCR1234C' });
  const conv2 = await ok('POST', `/leads/${lead.id}/convert`, { name: 'Ravi Labs LLP', entity_type: 'LLP' });
  const c1 = await ok('GET', `/clients/${conv.client_id}`);
  assert.equal(c1.client.lead_code, lead.lead_code);
  assert.equal(c1.siblings[0].id, conv2.client_id);
  assert.equal(c1.tasks.length, 1, 'individual tasks moved to first entity');

  // GST mandatory fields
  const bad = await api('PATCH', `/clients/${conv.client_id}`, { gst_registered: true });
  assert.equal(bad.status, 400);
  await ok('PATCH', `/clients/${conv.client_id}`, { gst_registered: true, gstin: '33AABCR1234C1Z5', gst_reg_date: '2026-06-15' });

  // 3.2 INC-20A + ADT-1 automation
  const inc = (await ok('POST', '/tasks', { client_id: conv.client_id, task_type_id: tt('INC-20A'), assignee_id: staff.user.id, period_fy: '2026-27' })).task;
  const adt = (await ok('POST', '/tasks', { client_id: conv.client_id, task_type_id: tt('Auditor appointment (ADT-1)'), assignee_id: staff.user.id, period_fy: '2026-27', srn: 'AB1234567' })).task;
  await ok('PATCH', `/tasks/${inc.id}`, { status: 'Completed' });
  await ok('PATCH', `/tasks/${adt.id}`, { status: 'Completed' });
  let prof = await ok('GET', `/clients/${conv.client_id}?cfy=2026-27`);
  assert.equal(prof.client.inc20a_filed, 1);
  assert.equal(prof.client.auditor_by_earendil, 1);
  assert.equal(prof.client.auditor_period_from, '2026-05-10');
  assert.equal(prof.compliance.row.inc20a.value, 'Filed');
  assert.equal(prof.compliance.row.adt1.extra, 'AB1234567');
  assert.ok(prof.services.some((s: any) => s.service === 'INC-20A'), 'services handled derived');
  const manual = await api('PATCH', `/clients/${conv.client_id}`, { inc20a_filed: 0 });
  assert.equal(manual.status, 400, 'INC-20A is not manual');

  // reopen withdraws effects
  await ok('PATCH', `/tasks/${inc.id}`, { status: 'Pending' });
  prof = await ok('GET', `/clients/${conv.client_id}?cfy=2026-27`);
  assert.equal(prof.client.inc20a_filed, 0);
  assert.equal(prof.compliance.row.inc20a.value, null);
  await ok('PATCH', `/tasks/${inc.id}`, { status: 'Completed' });

  // 7.3 GST filing task → grid
  const g = (await ok('POST', '/tasks', { client_id: conv.client_id, task_type_id: tt('GSTR-3B'), assignee_id: staff.user.id, period_month: '2026-07', gst_nature: 'Regular' })).task;
  await ok('PATCH', `/tasks/${g.id}`, { status: 'Completed' });
  const gst = await ok('GET', '/dashboards/gst?fy=2026-27');
  const row = gst.rows.find((r: any) => r.id === conv.client_id);
  const line = row.lines.find((l: any) => l.return_type === 'GSTR-3B');
  assert.equal(line.cells[gst.months.indexOf('2026-04')].status, 'NA', 'before registration → NA');
  assert.equal(line.cells[gst.months.indexOf('2026-07')].status, 'Filed');

  // 7.4 compliance overall automation
  for (const name of ['Financial statements', 'AOC-4', 'MGT-7A', 'Income tax return (ITR)']) {
    const t = (await ok('POST', '/tasks', { client_id: conv.client_id, task_type_id: tt(name), assignee_id: staff.user.id, period_fy: '2026-27',
      completion_value: name === 'Financial statements' ? 'Signed by client' : undefined })).task;
    await ok('PATCH', `/tasks/${t.id}`, { status: 'Completed' });
    if (name === 'MGT-7A') {
      const cmp = await ok('GET', '/dashboards/compliance?fy=2026-27');
      assert.equal(cmp.rows.find((r: any) => r.client_id === conv.client_id).overall, 'ITR only pending');
    }
  }
  const cmp = await ok('GET', '/dashboards/compliance?fy=2026-27');
  const cr = cmp.rows.find((r: any) => r.client_id === conv.client_id);
  assert.equal(cr.overall, 'Completed');
  assert.equal(cr.stage, '1st year');
  const llp = cmp.rows.find((r: any) => r.client_id === conv2.client_id);
  assert.equal(llp.cells.inc20a.na, true, 'LLP has no INC-20A');
  assert.ok(cmp.summary.inc20a.Filed >= 1);

  // invalid manual dropdown value rejected
  const badCell = await api('PUT', '/dashboards/compliance/cell', { client_id: conv.client_id, fy: '2026-27', item: 'dpt3', value: 'Not need' });
  assert.equal(badCell.status, 400);
  await ok('PUT', '/dashboards/compliance/cell', { client_id: conv.client_id, fy: '2026-27', item: 'dpt3', value: 'Not needed', note: 'Client confirmed no deposits' });

  // 3.3 credentials: masked, reveal logged, denied for users without right
  await ok('PUT', `/clients/${conv.client_id}/credentials`, { field: 'gst', username: 'ravitech_gst', password: 'Secret#1' });
  prof = await ok('GET', `/clients/${conv.client_id}`);
  assert.equal(prof.client.gst_login.password, '••••••••');
  assert.ok(!JSON.stringify(prof).includes('Secret#1'));
  const rev = await ok('POST', `/clients/${conv.client_id}/credentials/reveal`, { field: 'gst' });
  assert.equal(rev.credential.password, 'Secret#1');
  const audit = await ok('GET', '/audit?action=credential.view');
  assert.equal(audit.rows.length, 1);
  const sl = await api('POST', '/auth/login', { email: 'a@test.local', password: 'Staff12345' });
  const staffCookie = sl.setCookie!.split(';')[0];
  const denied = await api('POST', `/clients/${conv.client_id}/credentials/reveal`, { field: 'gst' }, staffCookie);
  assert.equal(denied.status, 400);
  // staff without view_all only sees own work; cannot reassign
  const staffTasks = await ok('GET', '/tasks', undefined, staffCookie);
  assert.ok(staffTasks.rows.every((t: any) => t.assignee_id === staff.user.id));
  const re = await api('PATCH', `/tasks/${inc.id}`, { assignee_id: 1 }, staffCookie);
  assert.equal(re.status, 403);

  // 5.5 reassignment history
  await ok('PATCH', `/tasks/${g.id}`, { assignee_id: 1, note: 'Staff A on leave' });
  const hist = await ok('GET', `/tasks/${g.id}`);
  assert.ok(hist.history.some((h: any) => h.field === 'assignee' && h.old_value === 'Staff A' && h.note === 'Staff A on leave'));

  // reminders (simulate mode)
  await ok('PATCH', `/clients/${conv.client_id}`, { poc_mobile: '9876543210', poc_email: 'ravi@example.com' });
  const tpl = (await ok('GET', '/reminders/templates')).rows.find((t: any) => t.reminder_type === 'Pending documents' && t.channel === 'whatsapp');
  const sent = await ok('POST', '/reminders/send', { channel: 'whatsapp', template_id: tpl.id, client_id: conv.client_id, task_id: inc.id });
  assert.equal(sent.status, 'simulated');
  prof = await ok('GET', `/clients/${conv.client_id}`);
  assert.match(prof.reminders[0].body, /Ravi|INC-20A/);

  // inbound email webhook → lead with code; repeat appends
  const settings = await ok('GET', '/settings');
  const wh = await fetch(`${BASE}/webhooks/email?key=${settings.inbound_email_key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Arun <arun@example.com>', subject: 'Need GST registration', text: 'Please call me', 'Message-Id': 'm1' }) });
  const whj = await wh.json();
  assert.equal(whj.created, true);
  const dup = await (await fetch(`${BASE}/webhooks/email?key=${settings.inbound_email_key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'arun@example.com', subject: 'Re', text: 'again', 'Message-Id': 'm2' }) })).json();
  assert.equal(dup.created, false);
  const badKey = await fetch(`${BASE}/webhooks/email?key=nope`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(badKey.status, 401);

  // WhatsApp webhook
  const wa = await (await fetch(`${BASE}/webhooks/whatsapp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    entry: [{ changes: [{ value: { contacts: [{ wa_id: '919000000001', profile: { name: 'Priya' } }], messages: [{ id: 'wamid.1', from: '919000000001', type: 'text', text: { body: 'Want to start an LLP' } }] } }] }] }) })).json();
  assert.equal(wa.created, 1);
  const leads = await ok('GET', '/leads?source=WhatsApp');
  assert.equal(leads.rows[0].name, 'Priya');

  // search by lead code
  const s = await ok('GET', `/search?q=${lead.lead_code}`);
  assert.equal(s.clients.length, 2);

  // export
  const ex = await api('POST', '/excel/export', { filename: 'tasks', sheets: [{ name: 'Tasks', columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] }] });
  assert.equal(ex.status, 200);
  assert.ok((ex.data as ArrayBuffer).byteLength > 1000);

  // overview
  const ov = await ok('GET', '/overview');
  assert.ok(ov.counts.open >= 0);

  // KYC record → derived KYC status (7.4 "linked from the KYC record")
  const cid = conv.client_id;
  await ok('POST', `/clients/${cid}/directors`, { name: 'Dir One', pan: 'ABCDE1234F', din: '01234567' });
  let kyc = await ok('GET', `/clients/${cid}/kyc`);
  assert.equal(kyc.status, 'Pending');
  assert.ok(kyc.items.some((i: any) => i.party === 'Dir One' && i.doc_type === 'PAN card'));
  const first = kyc.items[0];
  let put = await ok('PUT', `/clients/${cid}/kyc`, { director_id: first.director_id, doc_type: first.doc_type, status: 'Received' });
  assert.equal(put.kyc_status, 'Partial');
  for (const i of kyc.items) await ok('PUT', `/clients/${cid}/kyc`, { director_id: i.director_id, doc_type: i.doc_type, status: i === first ? 'Verified' : 'Received' });
  prof = await ok('GET', `/clients/${cid}`);
  assert.equal(prof.client.kyc_status, 'Completed');
  // a new director adds pending documents, so KYC drops back to Partial
  await ok('POST', `/clients/${cid}/directors`, { name: 'Dir Two' });
  prof = await ok('GET', `/clients/${cid}`);
  assert.equal(prof.client.kyc_status, 'Partial');
  // manual edits can no longer override a derived status
  await ok('PATCH', `/clients/${cid}`, { kyc_status: 'Completed' });
  prof = await ok('GET', `/clients/${cid}`);
  assert.equal(prof.client.kyc_status, 'Partial');
  const badKyc = await api('PUT', `/clients/${cid}/kyc`, { doc_type: 'Passport of the moon', status: 'Received' });
  assert.equal(badKyc.status, 400);

  // group structure: COI no./date auto-filled from a linked client (3.5)
  const other = s.clients.find((x: any) => x.id !== cid);
  await ok('PATCH', `/clients/${other.id}`, { cin: 'U62000TN2026PTC123456', incorporation_date: '2026-07-01' });
  await ok('POST', `/clients/${cid}/groups`, { relation: 'Subsidiary', name: 'x', linked_client_id: other.id, coi: 'India' });
  prof = await ok('GET', `/clients/${cid}`);
  const grp = prof.groups.find((g: any) => g.linked_client_id === other.id);
  assert.equal(grp.coi_no, 'U62000TN2026PTC123456');
  assert.equal(grp.coi_date, '2026-07-01');

  // channel connection test reports missing credentials instead of pretending
  const ch = await ok('POST', '/reminders/channels', { kind: 'email', label: 'Office', address: 'office@test.local', config: {}, capture_leads: true });
  const t = await ok('POST', `/reminders/channels/${ch.id}/test`, {});
  assert.equal(t.ok, false);
  assert.ok(t.steps.some((x: any) => x.step.startsWith('SMTP') && !x.ok));
  meta2: {
    const m = await ok('GET', '/meta');
    assert.equal(m.messaging.mode, 'simulate');
    assert.equal(m.messaging.channels, 1);
  }

  // cross-origin write blocked
  const xo = await fetch(`${BASE}/leads`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, origin: 'https://evil.example' }, body: '{"name":"x"}' });
  assert.equal(xo.status, 403);
});

test('migration: unmapped sheet values can be mapped and are reused', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Accounting 25-26');
  ws.addRow(['S.No', 'Client', 'Entity', 'INC-20A', 'Remarks']);
  ws.addRow([1, 'Mapping Test Pvt Ltd', 'Private Limited', 'acct opened, photo pending', 'no response / will send']);
  ws.addRow([2, 'Mapping Two Pvt Ltd', 'Private Limited', 'filed', '']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const upload = async (dry: boolean) => {
    const fd = new FormData();
    fd.append('file', new Blob([buf]), 'tracker.xlsx');
    fd.append('fy', '2025-26');
    fd.append('dry_run', String(dry));
    const r = await fetch(BASE + '/excel/import/compliance', { method: 'POST', headers: { cookie }, body: fd });
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data));
    return data;
  };

  let rep = await upload(true);
  assert.deepEqual(Object.keys(rep.unmapped.inc20a), ['acct opened, photo pending']);

  // invalid value rejected; valid one saved
  const bad = await api('PUT', '/excel/status-mappings', { mappings: { inc20a: { 'acct opened, photo pending': 'Paid' } } });
  assert.equal(bad.status, 400);
  const saved = await ok('PUT', '/excel/status-mappings', { mappings: { inc20a: { 'Acct opened,  Photo pending': 'Only bank statement collected' } } });
  assert.equal(saved.inc20a['acct opened, photo pending'], 'Only bank statement collected');

  rep = await upload(true);
  assert.equal(rep.unmapped.inc20a, undefined);
  rep = await upload(false);
  assert.equal(rep.created, 2);

  const dash = await ok('GET', '/dashboards/compliance?fy=2025-26&q=Mapping%20Test');
  const row = dash.rows.find((r: any) => r.name === 'Mapping Test Pvt Ltd');
  assert.equal(row.cells.inc20a.value, 'Only bank statement collected');

  // clearing a mapping
  const cleared = await ok('PUT', '/excel/status-mappings', { mappings: { inc20a: { 'acct opened, photo pending': null } } });
  assert.equal(cleared.inc20a, undefined);
});
