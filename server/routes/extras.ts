// Custom fields (admin-defined) and the per-user calendar feed (iCal subscription for Google / Outlook / Apple Calendar).
import { Router } from 'express';
import crypto from 'node:crypto';
import { all, get, getSetting, run } from '../db.ts';
import { assertClientVisible, bad, leadScope, notFound, requireAdmin, requireAuth, requirePerm } from '../http.ts';
import { audit, sha256 } from '../services/security.ts';
import { CUSTOM_ENTITIES, listFields, saveField, saveValues, valuesFor, type CustomEntity } from '../services/custom-fields.ts';

export const extras = Router();

// ---------- custom fields ----------
const entityOf = (v: unknown): CustomEntity => {
  if (!CUSTOM_ENTITIES.includes(v as CustomEntity)) throw bad('Entity must be client or lead');
  return v as CustomEntity;
};
extras.get('/custom-fields', requireAuth, (req, res) => {
  res.json({ rows: listFields(entityOf(req.query.entity || 'client'), req.query.all === '1') });
});
extras.post('/custom-fields', requireAuth, requireAdmin, (req, res) => {
  const id = saveField(req.body || {});
  audit(req.user!.id, 'custom_field.create', 'custom_field', id, req.body, req.ip);
  res.status(201).json({ id });
});
extras.patch('/custom-fields/:id', requireAuth, requireAdmin, (req, res) => {
  saveField(req.body || {}, Number(req.params.id));
  audit(req.user!.id, 'custom_field.update', 'custom_field', Number(req.params.id), req.body, req.ip);
  res.json({ ok: true });
});

function assertLeadVisible(req: any, id: number) {
  const s = leadScope(req);
  if (!get(`SELECT 1 FROM leads l WHERE l.id = ? AND ${s.sql}`, [id, ...s.params])) throw notFound('Lead');
}
extras.get('/custom-values/:entity/:id', requireAuth, (req, res) => {
  const entity = entityOf(req.params.entity), id = Number(req.params.id);
  if (entity === 'client') assertClientVisible(req, id); else assertLeadVisible(req, id);
  res.json({ fields: listFields(entity), values: valuesFor(entity, id) });
});
extras.put('/custom-values/:entity/:id', requireAuth, requirePerm('edit'), (req, res) => {
  const entity = entityOf(req.params.entity), id = Number(req.params.id);
  if (entity === 'client') assertClientVisible(req, id); else assertLeadVisible(req, id);
  const values = saveValues(entity, id, req.body?.values || {});
  audit(req.user!.id, `${entity}.custom_fields`, entity, id, Object.keys(req.body?.values || {}), req.ip);
  res.json({ values });
});

// ---------- calendar feed ----------
extras.get('/auth/calendar', requireAuth, (req, res) => {
  const u = get('SELECT calendar_token FROM users WHERE id = ?', [req.user!.id]);
  res.json({ enabled: !!u.calendar_token });
});
/** Issues a new secret feed URL (the token is shown once; only its hash is stored). */
extras.post('/auth/calendar', requireAuth, (req, res) => {
  const token = crypto.randomBytes(24).toString('base64url');
  run('UPDATE users SET calendar_token = ? WHERE id = ?', [sha256(token), req.user!.id]);
  audit(req.user!.id, 'auth.calendar_token', 'user', req.user!.id, null, req.ip);
  const origin = `${req.protocol}://${req.get('host')}`;
  res.json({ url: `${origin}/api/calendar/${token}.ics` });
});
extras.delete('/auth/calendar', requireAuth, (req, res) => {
  run('UPDATE users SET calendar_token = NULL WHERE id = ?', [req.user!.id]);
  res.json({ ok: true });
});

const icsEscape = (s: unknown) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (d: string) => d.replace(/-/g, '');
const addDay = (d: string) => new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10).replace(/-/g, '');
/** RFC 5545 lines are folded at 75 octets. */
const fold = (line: string) => line.length <= 74 ? line : line.match(/.{1,73}/g)!.join('\r\n ');

extras.get('/calendar/:file', (req, res) => {
  const token = String(req.params.file).replace(/\.ics$/, '');
  const user = get('SELECT * FROM users WHERE calendar_token = ? AND active = 1', [sha256(token)]);
  if (!user) return res.status(404).type('text').send('Calendar feed not found. Generate a new link in the CRM.');
  const firm = getSetting('firm_name', 'Earendil');
  const events: { uid: string; date: string; summary: string; desc: string }[] = [];
  for (const t of all(`SELECT t.id, t.reference_no, t.nature_of_work, t.due_date, t.status, COALESCE(c.name, l.name) AS who
      FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id
      WHERE t.assignee_id = ? AND t.status != 'Completed' AND t.due_date IS NOT NULL`, [user.id]))
    events.push({ uid: `task-${t.id}`, date: t.due_date, summary: `${t.nature_of_work} · ${t.who ?? ''}`, desc: `${t.reference_no} · ${t.status}` });
  for (const d of all(`SELECT d.id, d.name, d.dsc_expiry_date, c.name AS client FROM directors d JOIN clients c ON c.id = d.client_id
      WHERE d.dsc_expiry_date IS NOT NULL AND d.dsc_expiry_date >= date('now', '-30 days') AND c.status = 'Active'
        AND (c.assigned_to = ? OR c.assigned_intern = ?)`, [user.id, user.id]))
    events.push({ uid: `dsc-${d.id}-${d.dsc_expiry_date}`, date: d.dsc_expiry_date, summary: `DSC expires · ${d.name} (${d.client})`, desc: 'Digital signature certificate expiry' });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const host = req.get('host') || 'crm';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${icsEscape(firm)}//CRM//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(`${firm} CRM · ${user.name}`)}`, 'X-PUBLISHED-TTL:PT1H', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@${host}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${icsDate(e.date)}`, `DTEND;VALUE=DATE:${addDay(e.date)}`,
      fold(`SUMMARY:${icsEscape(e.summary)}`), fold(`DESCRIPTION:${icsEscape(e.desc)}`), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.type('text/calendar; charset=utf-8').send(lines.join('\r\n') + '\r\n');
});

// ---------- notifications ----------
extras.get('/notifications', requireAuth, (req, res) => {
  const limit = Math.min(100, Number(req.query.limit) || 30);
  res.json({
    rows: all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ?', [req.user!.id, limit]),
    unread: get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [req.user!.id])!.n,
  });
});
extras.post('/notifications/read', requireAuth, (req, res) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
  if (ids.length) run(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`, [req.user!.id, ...ids]);
  else run(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`, [req.user!.id]);
  res.json({ ok: true });
});
extras.get('/auth/preferences', requireAuth, (req, res) => {
  const u = get('SELECT notify_digest FROM users WHERE id = ?', [req.user!.id]);
  res.json({ notify_digest: !!u.notify_digest });
});
extras.put('/auth/preferences', requireAuth, (req, res) => {
  if (req.body?.notify_digest !== undefined) run('UPDATE users SET notify_digest = ? WHERE id = ?', [req.body.notify_digest ? 1 : 0, req.user!.id]);
  res.json({ ok: true });
});

// Home dashboard layout: an ordered list of widgets with a width and a hidden flag. null = the default layout.
const WIDGET_SIZES = [4, 6, 8, 12];
extras.get('/auth/dashboard-layout', requireAuth, (req, res) => {
  const u = get('SELECT dashboard_layout FROM users WHERE id = ?', [req.user!.id]);
  let layout = null;
  try { layout = u?.dashboard_layout ? JSON.parse(u.dashboard_layout) : null; } catch { layout = null; }
  res.json({ layout });
});
extras.put('/auth/dashboard-layout', requireAuth, (req, res) => {
  const raw = req.body?.layout;
  if (raw === null) { run('UPDATE users SET dashboard_layout = NULL WHERE id = ?', [req.user!.id]); return res.json({ ok: true }); }
  if (!Array.isArray(raw) || raw.length > 30) throw bad('layout must be a list of at most 30 widgets');
  const seen = new Set<string>();
  const layout = raw.map((w: any) => {
    const id = String(w?.id ?? '');
    if (!/^[a-z_]{1,32}$/.test(id) || seen.has(id)) throw bad('Invalid or repeated widget id');
    seen.add(id);
    const size = Number(w?.size);
    if (!WIDGET_SIZES.includes(size)) throw bad(`Widget size must be one of ${WIDGET_SIZES.join(', ')}`);
    return { id, size, hidden: !!w?.hidden };
  });
  run('UPDATE users SET dashboard_layout = ? WHERE id = ?', [JSON.stringify(layout), req.user!.id]);
  res.json({ ok: true });
});
