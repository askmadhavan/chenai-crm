// Human-readable API reference served at /api/docs.
export const API_DOCS_HTML = (events: readonly string[]) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>CRM API</title>
<style>
  body{margin:0;background:#F5F5F5;color:#242424;font:15px/1.6 "Segoe UI",system-ui,sans-serif}
  main{max-width:860px;margin:0 auto;padding:32px 16px 64px}
  h1{font-size:26px;margin:0 0 4px} h2{font-size:18px;margin:32px 0 8px;padding-top:8px;border-top:1px solid #E0E0E0}
  code,pre{font-family:"Cascadia Mono",Consolas,ui-monospace,monospace;font-size:13px}
  pre{background:#fff;border:1px solid #E0E0E0;border-radius:6px;padding:12px;overflow:auto}
  table{border-collapse:collapse;width:100%;background:#fff;font-size:14px} td,th{border-bottom:1px solid #E0E0E0;padding:6px 10px;text-align:left;vertical-align:top}
  th{background:#FAFAFA;font-weight:600} .m{font-weight:600;color:#0A3D91}
</style></head><body><main>
<h1>CRM REST API</h1>
<p>JSON over HTTPS. Every endpoint the web app uses is available to API keys, with the same permission checks as the key's owner.</p>

<h2>Authentication</h2>
<p>An admin creates keys under <b>Settings → Integrations</b>. Send the key as a bearer token. <b>Read</b> keys may only use GET; <b>read/write</b> keys may also POST, PUT, PATCH and DELETE.</p>
<pre>curl -H "Authorization: Bearer crm_xxxxxxxx" https://YOUR-CRM/api/clients?limit=50</pre>
<p>Errors return <code>{"error": "message"}</code> with 400 (validation), 401 (bad key), 403 (not allowed), 404 or 409.</p>

<h2>Main endpoints</h2>
<table><tr><th>Method</th><th>Path</th><th>What</th></tr>
<tr><td class="m">GET</td><td><code>/api/clients?q=&amp;page=&amp;limit=</code></td><td>Clients (with custom fields)</td></tr>
<tr><td class="m">POST</td><td><code>/api/clients</code></td><td>Create client: name, entity_type, pan, gst_registered, gstin, gst_reg_date, poc_name, poc_email, poc_mobile…</td></tr>
<tr><td class="m">GET</td><td><code>/api/clients/:id</code></td><td>Client profile with tasks, directors, compliance</td></tr>
<tr><td class="m">PATCH</td><td><code>/api/clients/:id</code></td><td>Update client</td></tr>
<tr><td class="m">GET / PUT</td><td><code>/api/custom-values/client/:id</code></td><td>Custom field values <code>{"values": {"key": "value"}}</code></td></tr>
<tr><td class="m">GET</td><td><code>/api/leads</code></td><td>Leads</td></tr>
<tr><td class="m">POST</td><td><code>/api/leads</code></td><td>Create lead: name, mobile or email, service_required, referred_by</td></tr>
<tr><td class="m">GET</td><td><code>/api/tasks?status=&amp;client_id=&amp;assignee=&amp;open=1&amp;overdue=1</code></td><td>Tasks</td></tr>
<tr><td class="m">POST</td><td><code>/api/tasks</code></td><td>Create task: client_id or lead_id, task_type_id, assignee_id, due_date, fee_amount</td></tr>
<tr><td class="m">PATCH</td><td><code>/api/tasks/:id</code></td><td>Update status, assignee, due date…</td></tr>
<tr><td class="m">POST</td><td><code>/api/tasks/:id/time</code></td><td>Log time: minutes or hours, work_date, note</td></tr>
<tr><td class="m">GET</td><td><code>/api/billing/invoices?status=open|overdue|Paid&amp;client_id=</code></td><td>Invoices (needs billing right)</td></tr>
<tr><td class="m">POST</td><td><code>/api/billing/invoices</code></td><td>Create GST invoice: client_id, lines[{task_id?, description, sac, qty, rate, gst_rate}]</td></tr>
<tr><td class="m">GET</td><td><code>/api/billing/invoices/:id/pdf</code></td><td>Invoice PDF</td></tr>
<tr><td class="m">POST</td><td><code>/api/billing/payments</code></td><td>Record payment: invoice_id or client_id, amount, paid_on, mode, reference</td></tr>
<tr><td class="m">GET</td><td><code>/api/billing/clients/:id/ledger</code></td><td>Statement of account</td></tr>
<tr><td class="m">GET / POST</td><td><code>/api/quotes</code></td><td>Quotations</td></tr>
<tr><td class="m">POST</td><td><code>/api/reports/run</code></td><td>Run a report: dataset, group_by[], measures[], from, to (see <code>GET /api/reports/catalog</code>)</td></tr>
<tr><td class="m">GET</td><td><code>/api/meta</code></td><td>Lists: task types, statuses, users, entity types…</td></tr>
<tr><td class="m">GET</td><td><code>/api/health</code></td><td>Uptime check (no key needed)</td></tr>
</table>

<h2>Webhooks</h2>
<p>Add endpoints under <b>Settings → Integrations</b>. Each event is POSTed as JSON:</p>
<pre>{ "id": "uuid", "event": "invoice.created", "created_at": "2026-12-23T10:00:00Z", "data": { … } }</pre>
<p>Events: ${events.map((e) => `<code>${e}</code>`).join(', ')}.</p>
<p>Headers: <code>X-CRM-Event</code>, <code>X-CRM-Delivery</code>, <code>X-CRM-Timestamp</code>, <code>X-CRM-Signature: sha256=&lt;hex&gt;</code>.
The signature is HMAC-SHA256 of <code>timestamp + "." + raw body</code> with the endpoint's secret. Reply with any 2xx within 10 seconds;
other responses are retried after 1, 5, 30, 120 and 360 minutes.</p>
<pre>// Node.js
const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(req.headers['x-crm-timestamp'] + '.' + rawBody).digest('hex');
if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-crm-signature']))) return res.sendStatus(400);</pre>
</main></body></html>`;
