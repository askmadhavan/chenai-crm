// Deterministic demo dataset (fixed PRNG seed): every server instance that builds it gets identical records,
// which is what lets the Vercel demo run on per-instance SQLite in /tmp. All names are fictitious.
import { all, get, insert, run, tx } from './db.ts';
import { hashPassword, encrypt } from './services/security.ts';
import { createLead } from './services/leads.ts';
import { onTaskCompleted, ensureRegistration, recomputeOverall, upsertCompliance, type TaskRow } from './services/automation.ts';
import { newTaskRef, monthsOfFy, fyOf, prevFy } from './services/periods.ts';

import { createInvoice, recordPayment, saveBillingSettings, savePlan } from './services/billing.ts';
import { saveField, saveValues } from './services/custom-fields.ts';
import { saveQuote } from './services/quotes.ts';

export function seedDemo() {
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const daysFromNow = (n: number) => iso(new Date(Date.now() + n * 86400000));

  const STAFF = ['Divya Raman', 'Karthik Subramanian', 'Lakshmi Narayanan', 'Arjun Prakash', 'Nisha Balaji', 'Vignesh Kumar', 'Priya Sundaram'];
  const PERMS = ['view_all', 'create', 'edit', 'reassign', 'billing', 'send_reminders', 'export'];

  tx(() => {
    const staffIds: number[] = [];
    for (const [i, name] of STAFF.entries()) {
      const email = name.split(' ')[0].toLowerCase() + '@earendil.local';
      const ex = get('SELECT id FROM users WHERE email = ?', [email]);
      if (ex) { staffIds.push(ex.id); continue; }
      staffIds.push(insert('users', { name, email, password_hash: hashPassword(process.env.CRM_DEMO === '1' ? (process.env.CRM_DEMO_PASSWORD || 'Demo@1234') : 'Welcome123'), role: 'user', designation: i < 2 ? 'Senior associate' : i === 6 ? 'Intern' : 'Associate',
        permissions: JSON.stringify(i < 2 ? [...PERMS, 'view_sensitive', 'edit_sensitive', 'delete'] : i === 6 ? ['create', 'edit'] : PERMS), reporting_to: i < 2 ? 1 : staffIds[i % 2] }));
    }
    const tt = (name: string) => get('SELECT * FROM task_types WHERE name = ?', [name]);
    const mkTask = (o: any) => {
      const type = tt(o.type);
      const id = insert('tasks', { reference_no: newTaskRef(new Date(o.created || Date.now())), task_type_id: type.id, nature_of_work: type.name, client_id: o.client_id ?? null,
        lead_id: o.lead_id ?? null, assignee_id: o.assignee, reporting_to_id: o.reporting ?? 1, due_date: o.due ?? null, docs_received_date: o.docs ?? null,
        status: o.status ?? 'Pending', period_fy: o.fy ?? null, period_month: o.month ?? null, gst_nature: o.nature ?? null, completion_value: o.value ?? null,
        advance_paid: o.advance ? 1 : 0, advance_amount: o.advance ?? null, advance_date: o.advance ? (o.created || daysFromNow(-20)) : null,
        fee_amount: o.fee ?? null, created_by: 1, created_at: (o.created || daysFromNow(-Math.floor(rnd() * 60))) + ' 10:00:00', description: o.desc ?? null });
      run(`INSERT INTO task_history (task_id, user_id, field, new_value, note) VALUES (?,1,'created',?,?)`, [id, o.status ?? 'Pending', 'Demo data']);
      const t = get<TaskRow>('SELECT * FROM tasks WHERE id = ?', [id])!;
      ensureRegistration(t);
      if (t.status === 'Completed') {
        onTaskCompleted(t, 1);
        if (o.pay) run('UPDATE tasks SET payment_status = ?, invoice_no = ?, invoice_amount = ?, invoice_date = ?, txn_date = ?, txn_id = ? WHERE id = ?',
          [o.pay, 'INV-' + id, o.fee ?? 5000, daysFromNow(-10), o.pay === 'Payment done' ? daysFromNow(-3) : null, o.pay === 'Payment done' ? 'UTR' + (100000 + id) : null, id]);
      }
      return id;
    };

    const prefixes = ['Anand', 'Bharathi', 'Chola', 'Deccan', 'Everest', 'Fusion', 'Ganga', 'Harbour', 'Indus', 'Jasmine', 'Kaveri', 'Lotus', 'Marina', 'Nilgiri',
      'Orchid', 'Pallava', 'Quill', 'Ruby', 'Saffron', 'Tamarind', 'Udaya', 'Vaigai', 'Western Ghats', 'Yamuna', 'Zenith', 'Agastya', 'Banyan', 'Coral', 'Dhruva', 'Emerald',
      'Falcon', 'Garuda', 'Horizon', 'Ivory', 'Jade', 'Kestrel'];
    const kinds = ['Textiles', 'Software Solutions', 'Foods', 'Logistics', 'Healthcare', 'Engineering', 'Ventures', 'Analytics', 'Organics', 'Exports'];
    const fy = prevFy(fyOf());           // the tracker year, e.g. 2025-26
    const cur = fyOf();
    const fyStart = Number(fy.slice(0, 4));
    const referrals = ['Existing client', 'Google search', 'Startup TN', 'Other'];

    prefixes.forEach((p, i) => {
      const entity = i % 9 === 4 ? 'LLP' : i % 11 === 7 ? 'One Person Company' : i % 13 === 5 ? 'Partnership' : 'Private Limited';
      const suffix = entity === 'LLP' ? 'LLP' : entity === 'Partnership' ? '& Co' : entity === 'One Person Company' ? '(OPC) Private Limited' : 'Private Limited';
      const name = `${p} ${pick(kinds)} ${suffix}`;
      const incYear = fyStart - Math.floor(rnd() * 4) + (i % 6 === 0 ? 1 : 0);
      const inc = `${incYear}-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 27)).padStart(2, '0')}`;
      const mobile = '9' + String(800000000 + Math.floor(rnd() * 99999999)).slice(0, 9);
      const lead = createLead({ name: `${p} promoter`, mobile, email: `${p.toLowerCase().replace(/ /g, '')}@example.com`, referred_by: pick(referrals),
        service_required: entity === 'LLP' ? 'LLP incorporation' : 'Company incorporation', source: pick(['Manual', 'Manual', 'WhatsApp', 'Email'] as const), status: 'Converted' }, 1);
      const pan = 'AA' + 'BCFP'[i % 4] + 'C' + String.fromCharCode(65 + (i % 26)) + String(1000 + i * 37).slice(0, 4) + String.fromCharCode(65 + ((i * 7) % 26));
      const gst = rnd() > 0.35;
      const assigned = staffIds[i % 6];
      const clientId = insert('clients', { name, entity_type: entity, lead_code: lead.lead_code, origin_lead_id: lead.id, pan,
        gst_registered: gst ? 1 : 0, gstin: gst ? `33${pan}1Z${(i % 9) + 1}` : null, gst_reg_date: gst ? (inc > `${fyStart}-04-01` ? inc : `${fyStart}-0${1 + (i % 9)}-15`) : null,
        gst_scheme: gst && i % 5 === 0 ? 'QRMP' : 'Monthly', incorporation_date: entity === 'Partnership' ? null : inc,
        cin: entity === 'LLP' ? `AA${String.fromCharCode(65 + (i % 26))}-${1000 + i}` : entity === 'Partnership' ? null : `U${62000 + i * 11}TN${incYear}PTC${String(100000 + i * 977).slice(0, 6)}`,
        registered_address: `${10 + i}, ${pick(['Anna Salai', 'T. Nagar', 'Velachery', 'Guindy', 'Adyar', 'OMR'])}, Chennai 6000${String(10 + i).slice(0, 2)}`,
        nature_of_activity: pick(['IT services', 'Garment manufacturing', 'Food processing', 'Freight forwarding', 'Clinic chain', 'Precision engineering', 'Trading']),
        website: i % 3 ? `https://${p.toLowerCase().replace(/ /g, '')}.example.com` : null, status: i === 33 ? 'Left' : 'Active',
        left_reason: i === 33 ? 'Moved to an in-house accountant' : null, left_date: i === 33 ? `${fyStart}-09-30` : null,
        poc_name: `${p} promoter`, poc_mobile: mobile, poc_email: `${p.toLowerCase().replace(/ /g, '')}@example.com`, referred_by: lead ? pick(referrals) : null,
        kyc_status: pick(['Completed', 'Completed', 'Pending', 'Partial']), onboarded_date: inc, assigned_to: assigned, assigned_intern: staffIds[6], itr_preparer: staffIds[(i + 1) % 6], created_by: 1,
        it_login_enc: encrypt({ username: pan, password: 'Demo@' + (1000 + i) }), gst_login_enc: gst ? encrypt({ username: `${p.toLowerCase().replace(/ /g, '')}_gst`, password: 'Gst@' + (2000 + i) }) : null });
      if (gst) for (const rt of ['GSTR-1', 'GSTR-3B']) run('INSERT OR IGNORE INTO client_gst_types VALUES (?,?)', [clientId, rt]);
      for (let d = 0; d < (entity === 'Partnership' ? 0 : 2); d++) {
        insert('directors', { client_id: clientId, name: `${pick(['Ramesh', 'Suresh', 'Anitha', 'Kavitha', 'Prakash', 'Revathi'])} ${pick(['Iyer', 'Pillai', 'Reddy', 'Nair', 'Menon'])}`,
          address: 'Chennai', pan: 'AB' + 'CDP'[d] + 'PK' + String(2000 + i * 13 + d).slice(0, 4) + 'Z', din: String(9000000 + i * 101 + d).padStart(8, '0'), din_active: 1, is_poc: d === 0 ? 1 : 0,
          dsc_with_earendil: rnd() > 0.4 ? 1 : 0, dsc_reg_date: inc, dsc_expiry_date: daysFromNow(Math.floor(rnd() * 400) - 30),
          mca_login_enc: encrypt({ username: `dir${clientId}${d}`, password: 'Mca@' + (3000 + i) }) });
      }
      if (i % 12 === 2 && i > 2) insert('client_groups', { client_id: clientId, relation: 'Parent company', name: prefixes[i - 2] + ' Holdings', coi: 'India' });
      if (i === 10) insert('client_groups', { client_id: clientId, relation: 'Foreign shareholder', name: 'Kaveri Holdings Pte Ltd', coi: 'Singapore' });

      // ---- previous-year (tracker FY) compliance, partially via completed tasks ----
      const isCo = entity !== 'Partnership';
      const stageNew = inc >= `${fyStart}-01-01`;
      const a = staffIds[i % 6];
      const progress = rnd();
      if (isCo && stageNew && entity !== 'LLP') {
        if (progress > 0.3) mkTask({ type: 'INC-20A', client_id: clientId, assignee: a, status: 'Completed', fy, fee: 3000, pay: pick(['Payment done', 'Invoice shared – payment pending', 'Invoice not shared']) });
        else upsertCompliance(clientId, fy, 'inc20a', pick(['Bank a/c not opened', 'Only photo collected', 'DSC pending']), 'manual', a);
        if (progress > 0.2) mkTask({ type: 'Auditor appointment (ADT-1)', client_id: clientId, assignee: a, status: 'Completed', fy, fee: 2500, pay: 'Payment done' });
      }
      upsertCompliance(clientId, fy, 'annual_fee', pick(['Quotation not raised', 'No payment', 'Partial payment done', 'Full payment done', 'Full payment done']), 'manual', a);
      upsertCompliance(clientId, fy, 'fs_docs', progress > 0.5 ? 'CompuTax done' : pick(['Docs pending', 'Partial docs collected', 'Docs collected']), 'manual', a);
      if (isCo && entity !== 'LLP') upsertCompliance(clientId, fy, 'dpt3', pick(['Filed', 'Not needed', 'Need to file']), 'manual', a);
      if (progress > 0.45) mkTask({ type: 'Financial statements', client_id: clientId, assignee: a, status: 'Completed', fy, value: progress > 0.6 ? 'Signed by client' : 'FS sent to client' });
      if (progress > 0.6 && isCo) { mkTask({ type: entity === 'LLP' ? 'Form 11 (LLP)' : 'AOC-4', client_id: clientId, assignee: a, status: 'Completed', fy, fee: 6000, pay: pick(['Payment done', 'Invoice shared – payment pending']) });
        if (progress > 0.7) mkTask({ type: entity === 'LLP' ? 'Form 8 (LLP)' : 'MGT-7A', client_id: clientId, assignee: a, status: 'Completed', fy }); }
      if (progress > 0.75) mkTask({ type: 'Income tax return (ITR)', client_id: clientId, assignee: staffIds[(i + 1) % 6], status: 'Completed', fy, value: pick(['Original return', 'Nil filed']) });
      else if (progress > 0.55) upsertCompliance(clientId, fy, 'itr', 'JSON done', 'manual', a);
      if (progress < 0.5) mkTask({ type: 'Accounting', client_id: clientId, assignee: a, status: pick(['Docs not received', 'Pending', 'Confirmation pending from client']), fy, due: daysFromNow(Math.floor(rnd() * 40) - 10) });
      upsertCompliance(clientId, prevFy(fy), 'aoc4', rnd() > 0.2 ? 'Filed' : null, 'import', 1);
      upsertCompliance(clientId, prevFy(fy), 'mgt7a', rnd() > 0.2 ? 'Filed' : null, 'import', 1);
      upsertCompliance(clientId, prevFy(fy), 'itr', rnd() > 0.15 ? 'Original return' : 'JSON done', 'import', 1);
      recomputeOverall(clientId, fy);
      if (rnd() > 0.6) insert('followups', { client_id: clientId, fy, topic: 'fs_docs', note: pick(['Called – client will send bank statements by Friday', 'No response on WhatsApp', 'Partial docs received, sales register pending']), user_id: a });

      // ---- current-year GST ----
      if (gst) {
        const now = new Date().toISOString().slice(0, 7);
        for (const m of monthsOfFy(cur)) {
          if (m >= now) break;
          for (const rt of ['GSTR-1', 'GSTR-3B']) {
            const regM = (get('SELECT gst_reg_date FROM clients WHERE id = ?', [clientId]).gst_reg_date || '').slice(0, 7);
            if (m < regM) continue;
            if (i % 5 === 0 && !['06', '09', '12', '03'].includes(m.slice(5))) continue;
            const late = m >= monthsOfFy(cur)[6] && rnd() > 0.7;
            if (!late && rnd() > 0.15) mkTask({ type: rt, client_id: clientId, assignee: staffIds[(i + 2) % 6], status: 'Completed', month: m, nature: rnd() > 0.7 ? 'Nil' : 'Regular', created: `${m}-08` });
            else run(`INSERT OR IGNORE INTO gst_returns (client_id, period, return_type, nature, status, source) VALUES (?,?,?,?,?, 'manual')`, [clientId, m, rt, 'Regular', pick(['Not filed', 'Tax payment pending'])]);
          }
        }
        mkTask({ type: 'GSTR-3B', client_id: clientId, assignee: staffIds[(i + 2) % 6], status: pick(['Pending', 'Docs not received']), month: new Date().toISOString().slice(0, 7), due: daysFromNow(4 + (i % 5)) });
      }
    });

    // ---- open leads & registrations in progress ----
    const newLeads = [
      { name: 'Sanjay Krishnan', mobile: '9840011223', service_required: 'Private limited incorporation – food delivery startup', referred_by: 'Startup TN', source: 'WhatsApp' },
      { name: 'Fathima Begum', email: 'fathima.b@example.com', service_required: 'GST registration for boutique', referred_by: 'Google search', source: 'Email' },
      { name: 'Gokul Raj', mobile: '9884455667', service_required: 'LLP incorporation for architecture practice', referred_by: 'Existing client', source: 'Manual' },
      { name: 'Deepa Venkat', mobile: '9790012345', service_required: 'Trademark + company incorporation', referred_by: 'Google search', source: 'Manual' },
      { name: 'Mohammed Irfan', mobile: '9003344556', service_required: 'Income tax notice reply', referred_by: 'Other', source: 'WhatsApp' },
    ] as const;
    newLeads.forEach((l, i) => {
      const r = createLead({ ...l, source: l.source as any }, 1);
      if (i === 0 || i === 2 || i === 3) {
        run(`UPDATE leads SET status = 'Assigned', assignee_id = ? WHERE id = ?`, [staffIds[i], r.id]);
        mkTask({ type: 'DSC application', lead_id: r.id, assignee: staffIds[i], status: i === 3 ? 'Docs not received' : 'Completed', advance: 5000, docs: i === 3 ? null : daysFromNow(-12), fee: 12000, pay: i === 3 ? undefined : 'Invoice not shared' });
        if (i !== 3) mkTask({ type: 'Name reservation (RUN / SPICe+ Part A)', lead_id: r.id, assignee: staffIds[i], status: i === 0 ? 'Completed' : 'Senior approval pending', due: daysFromNow(3) });
        if (i === 0) mkTask({ type: 'Company incorporation', lead_id: r.id, assignee: staffIds[i], status: 'Pending', due: daysFromNow(10), advance: 10000 });
      }
    });
  });
  seedDemoBilling();
  return { clients: get('SELECT COUNT(*) n FROM clients').n, tasks: get('SELECT COUNT(*) n FROM tasks').n, leads: get('SELECT COUNT(*) n FROM leads').n };
}

/** A few months of GST invoices and receipts so the Billing pages have something to show. */
function seedDemoBilling() {
  saveBillingSettings({ legal_name: 'Earendil Associates', gst_registered: true, gstin: '33AAFFE1234K1Z2', pan: 'AAFFE1234K', state_code: '33',
    address: '2nd Floor, 14 Cathedral Road\nGopalapuram, Chennai 600086', email: 'accounts@earendil.local', phone: '+91 44 4000 1234',
    bank_name: 'HDFC Bank', account_name: 'Earendil Associates', account_no: '50200012345678', ifsc: 'HDFC0000123', upi_id: 'earendil@hdfcbank' });
  // Typical professional fees by category; give a slice of completed work a fee, then bill most of it.
  const FEES: Record<string, number> = { ROC: 4500, Accounts: 15000, 'Income tax': 6000, Registration: 12000, GST: 1500, Other: 3000 };
  const done = all(`SELECT t.id, t.client_id, t.nature_of_work, tt.category FROM tasks t LEFT JOIN task_types tt ON tt.id = t.task_type_id
    WHERE t.status = 'Completed' AND t.client_id IS NOT NULL AND t.invoice_no IS NULL AND COALESCE(t.payment_status, 'Invoice not shared') = 'Invoice not shared'
      AND COALESCE(tt.category, 'Other') != 'GST' ORDER BY t.id DESC LIMIT 40`);
  for (const t of done) run('UPDATE tasks SET fee_amount = COALESCE(fee_amount, ?) WHERE id = ?', [FEES[t.category] ?? 3000, t.id]);
  const candidates = all(`SELECT id, client_id, nature_of_work, fee_amount FROM tasks WHERE id IN (${done.map((t) => t.id).join(',') || 0}) ORDER BY id LIMIT 30`);
  const byClient = new Map<number, any[]>();
  for (const t of candidates) byClient.set(t.client_id, [...(byClient.get(t.client_id) || []), t]);
  const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
  const groups = [...byClient.entries()].slice(0, 12);
  let k = 0;
  for (const [clientId, ts] of groups) {
    const age = 6 + (groups.length - 1 - k) * 9; // oldest first so serials follow invoice dates; spread over ~3.5 months
    const id = createInvoice({ client_id: clientId, invoice_date: day(age), lines: ts.slice(0, 3).map((t) => ({ task_id: t.id, description: t.nature_of_work, rate: t.fee_amount })) }, 1);
    const inv = get('SELECT * FROM invoices WHERE id = ?', [id]);
    if (k % 3 === 0) recordPayment({ invoice_id: id, amount: inv.total, paid_on: day(Math.max(0, age - 5)), mode: 'UPI', reference: `UTR${4100000 + k}` }, 1);
    else if (k % 3 === 1) recordPayment({ invoice_id: id, amount: Math.round(inv.total / 2), paid_on: day(Math.max(0, age - 3)), mode: 'Bank transfer (NEFT/RTGS/IMPS)', reference: `NEFT${880000 + k}` }, 1);
    k++;
  }
  // Retainers, a custom field, a saved report and a client-portal login for the first client.
  const nextMonth1 = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  for (const [cid, desc, amt, freq] of [[1, 'Monthly accounting & GST compliance retainer', 8000, 'monthly'], [2, 'Quarterly accounting retainer', 18000, 'quarterly'],
    [4, 'Annual ROC & ITR compliance retainer', 45000, 'yearly']] as const)
    if (get('SELECT 1 FROM clients WHERE id = ?', [cid])) savePlan({ client_id: cid, description: desc, amount: amt, frequency: freq, next_date: nextMonth1 }, 1);
  saveField({ entity: 'client', label: 'Industry', type: 'select', options: ['Manufacturing', 'Trading', 'Services', 'Technology', 'Food & hospitality'] });
  saveField({ entity: 'client', label: 'Annual turnover (₹ lakh)', type: 'number' });
  saveField({ entity: 'lead', label: 'Expected fee (₹)', type: 'number' });
  saveValues('client', 1, { industry: 'Manufacturing', annual_turnover_lakh: 420 }, false);
  insert('saved_reports', { name: 'Revenue by service category', user_id: 1, shared: 1,
    config: JSON.stringify({ dataset: 'revenue', group_by: ['category'], measures: ['total', 'invoices'], sort: 'value', range: 'this_fy' }) });
  insert('saved_reports', { name: 'Tasks completed by staff this month', user_id: 1, shared: 1,
    config: JSON.stringify({ dataset: 'tasks', group_by: ['staff'], measures: ['completed', 'overdue', 'on_time'], sort: 'value', range: 'this_month' }) });
  // Quotations: one awaiting the demo client's reply in the portal, one accepted by a lead.
  const q1 = saveQuote({ client_id: 1, lines: [{ description: 'Statutory audit FY 2026-27', rate: 35000 }, { description: 'Tax audit (Form 3CD)', rate: 15000 }],
    notes: 'Government fees at actuals.' }, 1);
  run(`UPDATE quotes SET status = 'Sent', sent_at = datetime('now', '-2 days') WHERE id = ?`, [q1]);
  const firstLead = get(`SELECT id FROM leads WHERE status IN ('New','Assigned') ORDER BY id LIMIT 1`);
  if (firstLead) {
    const q2 = saveQuote({ lead_id: firstLead.id, lines: [{ description: 'Private limited incorporation (SPICe+, 2 DSC, PAN/TAN)', rate: 14000 }] }, 1);
    run(`UPDATE quotes SET status = 'Accepted', sent_at = datetime('now', '-5 days'), accepted_at = datetime('now', '-3 days'), accepted_by = 'Client (by phone, recorded by staff)' WHERE id = ?`, [q2]);
  }
  // Time logged on recent completed work, and a few notifications for the admin.
  const recent = all(`SELECT id, assignee_id, completed_at FROM tasks WHERE status = 'Completed' AND completed_at IS NOT NULL AND assignee_id IS NOT NULL ORDER BY id DESC LIMIT 40`);
  recent.forEach((t, i) => insert('time_entries', { task_id: t.id, user_id: t.assignee_id, work_date: t.completed_at, minutes: 30 + (i % 6) * 45, note: i % 3 ? 'Preparation and filing' : 'Client call and review', billable: i % 7 ? 1 : 0 }));
  for (const [title, body, link] of [['Payment received: ₹17,700 from Anand Textiles Private Limited', 'RCPT/26-27/0001 · invoice paid', '/clients/1?tab=billing'],
    ['Message from Anand (promoter)', 'Please confirm the GSTR-3B due date for December.', '/clients/1?tab=timeline']] as const)
    insert('notifications', { user_id: 1, kind: 'demo', title, body, link });
  insert('portal_users', { client_id: 1, name: 'Anand (promoter)', email: 'portal@anandtextiles.example', password_hash: hashPassword(process.env.CRM_DEMO_PASSWORD || 'Demo@1234'), created_by: 1 });
}
