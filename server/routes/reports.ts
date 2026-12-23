// Report builder API: dataset catalogue, run, saved reports (private or shared) with optional scheduled email.
import { Router } from 'express';
import { all, get, insert, run, update } from '../db.ts';
import { bad, notFound, requireAuth, toSessionUser } from '../http.ts';
import { audit } from '../services/security.ts';
import { datasetCatalog, reportHtml, runReport, type ReportConfig } from '../services/reports.ts';
import { sendReminder } from '../services/messaging.ts';
import { today } from '../services/periods.ts';

export const reports = Router();
reports.use(requireAuth);

reports.get('/catalog', (req, res) => res.json({ datasets: datasetCatalog(req.user!) }));
reports.post('/run', (req, res) => res.json(runReport(req, req.body || {})));

const cleanConfig = (c: any): ReportConfig => ({
  dataset: String(c?.dataset || ''), group_by: Array.isArray(c?.group_by) ? c.group_by.map(String).slice(0, 2) : [],
  measures: Array.isArray(c?.measures) ? c.measures.map(String).slice(0, 6) : [], from: c?.from || undefined, to: c?.to || undefined,
  sort: c?.sort === 'value' ? 'value' : 'group', range: c?.range || undefined,
} as ReportConfig & { range?: string });

function validSchedule(b: any) {
  const schedule = b.schedule === 'weekly' || b.schedule === 'monthly' ? b.schedule : null;
  const recipients = String(b.recipients || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  if (recipients.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) throw bad('Enter valid email addresses for recipients');
  if (schedule && !recipients.length) throw bad('Add at least one recipient for a scheduled report');
  return { schedule, recipients: recipients.join(', ') || null };
}

reports.get('/saved', (req, res) => {
  res.json({ rows: all(`SELECT r.*, u.name AS owner_name FROM saved_reports r JOIN users u ON u.id = r.user_id
    WHERE r.user_id = ? OR r.shared = 1 ORDER BY r.name`, [req.user!.id]).map((r) => ({ ...r, config: JSON.parse(r.config) })) });
});
reports.post('/saved', (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw bad('Name the report');
  const config = cleanConfig(b.config);
  runReport(req, config); // validates
  const id = insert('saved_reports', { name, config: JSON.stringify(config), user_id: req.user!.id, shared: b.shared ? 1 : 0, ...validSchedule(b) });
  audit(req.user!.id, 'report.save', 'report', id, { name }, req.ip);
  res.status(201).json({ id });
});
function ownReport(req: any) {
  const r = get('SELECT * FROM saved_reports WHERE id = ?', [Number(req.params.id)]);
  if (!r || (r.user_id !== req.user.id && req.user.role !== 'admin')) throw notFound('Report');
  return r;
}
reports.patch('/saved/:id', (req, res) => {
  const r = ownReport(req);
  const b = req.body || {};
  const config = b.config ? cleanConfig(b.config) : JSON.parse(r.config);
  if (b.config) runReport(req, config);
  update('saved_reports', r.id, { name: b.name ? String(b.name).slice(0, 80) : undefined, config: JSON.stringify(config),
    shared: b.shared === undefined ? undefined : b.shared ? 1 : 0, ...(b.schedule !== undefined || b.recipients !== undefined ? validSchedule({ ...r, ...b }) : {}) });
  res.json({ ok: true });
});
reports.delete('/saved/:id', (req, res) => {
  const r = ownReport(req);
  run('DELETE FROM saved_reports WHERE id = ?', [r.id]);
  res.json({ ok: true });
});

/** Rolling date ranges so a scheduled report always covers the period just ended. */
export function rangeFor(range: string | undefined, now = new Date()) {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  switch (range) {
    case 'this_month': return { from: iso(new Date(Date.UTC(y, m, 1))), to: today() };
    case 'last_month': return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
    case 'last_7': return { from: iso(new Date(now.getTime() - 7 * 86400_000)), to: today() };
    case 'this_fy': { const s = m >= 3 ? y : y - 1; return { from: `${s}-04-01`, to: today() }; }
    case 'last_fy': { const s = (m >= 3 ? y : y - 1) - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` }; }
    default: return null;
  }
}

/** Called by the scheduler: email weekly reports on Mondays and monthly reports on the 1st, once per period. */
export async function sendScheduledReports(now = new Date()) {
  const due = all(`SELECT r.*, u.* , r.id AS rid, r.name AS rname FROM saved_reports r JOIN users u ON u.id = r.user_id
    WHERE r.schedule IS NOT NULL AND u.active = 1`);
  let sent = 0;
  for (const r of due) {
    const dayKey = now.toISOString().slice(0, 10);
    const isDue = r.schedule === 'weekly' ? now.getDay() === 1 : now.getDate() === 1;
    if (!isDue || (r.last_sent_at && r.last_sent_at.slice(0, 10) === dayKey)) continue;
    const config = JSON.parse(r.config);
    const range = rangeFor(r.schedule === 'weekly' ? 'last_7' : 'last_month', now); // the period just ended
    if (range) Object.assign(config, range);
    const fakeReq = { user: toSessionUser(r) } as any; // runs with the owner's visibility
    try {
      const result = runReport(fakeReq, config);
      const period = config.from || config.to ? `${config.from ?? '…'} to ${config.to ?? '…'}` : 'all dates';
      for (const to of String(r.recipients).split(',').map((x: string) => x.trim()).filter(Boolean))
        await sendReminder({ channel: 'email', to, subject: `${r.rname} · ${period}`, body: `${r.rname}\n${result.dataset} · ${period}\n\nOpen the CRM to see the full report.`,
          html: reportHtml(r.rname, result, period), reminderType: 'General', trigger: 'auto' });
      run(`UPDATE saved_reports SET last_sent_at = datetime('now') WHERE id = ?`, [r.rid]);
      sent++;
    } catch (e) { console.error('[reports] scheduled report failed', r.rid, e); }
  }
  return sent;
}
