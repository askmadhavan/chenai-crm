// Auth, users & rights management (section 4), meta lists, global search, home overview, audit log.
import { Router } from 'express';
import { all, get, run, insert, update, getSetting, setSetting } from '../db.ts';
import {
  HttpError, bad, forbidden, notFound, paginate, requireAdmin, requireAuth, toSessionUser, SESSION_COOKIE, SESSION_DAYS,
  str, int, bool, taskScope, clientScope, leadScope, can, isDemoAccount,
} from '../http.ts';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { audit, decrypt, encrypt, hashPassword, hmac, newToken, sha256, validatePassword, verifyPassword } from '../services/security.ts';
import { newRecoveryCodes, newTotpSecret, otpauthUri, recoveryLeft, useRecoveryCode, verifyTotp } from '../services/totp.ts';
import * as C from '../constants.ts';
import { fyList, fyOf, today, DEFAULT_LEAD_CODE_FORMAT } from '../services/periods.ts';
import { trackerFy } from '../services/automation.ts';
import { TEMPLATE_VARIABLES } from '../services/messaging.ts';
import { autoSettings } from '../services/scheduler.ts';
import { DEMO, DEMO_ACCOUNTS, DEMO_PASSWORD, signedSessionToken } from '../demo.ts';

export const core = Router();

// ---------- auth ----------
const attempts = new Map<string, { n: number; until: number }>();
function throttle(key: string) {
  const a = attempts.get(key);
  if (a && a.until > Date.now()) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  return a;
}
function failAttempt(key: string) {
  const n = (attempts.get(key)?.n || 0) + 1;
  attempts.set(key, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
}

function startSession(req: any, res: any, u: any) {
  const token = DEMO ? signedSessionToken(u.id, SESSION_DAYS) : newToken();
  run(`INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'), ?)`,
    [sha256(token), u.id, String(req.headers['user-agent'] || '').slice(0, 200)]);
  run(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`, [u.id]);
  run(`DELETE FROM sessions WHERE expires_at < datetime('now')`);
  audit(u.id, 'auth.login', 'user', u.id, null, req.ip);
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && process.env.CRM_INSECURE_COOKIE !== '1', maxAge: SESSION_DAYS * 86400_000, path: '/' });
  res.json({ user: toSessionUser(u) });
}

// Pending two-step token: proves the password step passed. Valid 5 minutes, bound to the user's password hash.
const MFA_TTL = 5 * 60_000;
const mfaToken = (u: any) => { const p = `${u.id}.${Date.now() + MFA_TTL}`; return `${p}.${hmac(`mfa.${p}.${u.password_hash}`)}`; };
function readMfaToken(t: string) {
  const m = /^(\d+)\.(\d+)\.([A-Za-z0-9_-]+)$/.exec(String(t || ''));
  if (!m || Number(m[2]) < Date.now()) return null;
  const u = get('SELECT * FROM users WHERE id = ? AND active = 1', [Number(m[1])]);
  if (!u) return null;
  const expected = Buffer.from(hmac(`mfa.${m[1]}.${m[2]}.${u.password_hash}`));
  const got = Buffer.from(m[3]);
  return expected.length === got.length && crypto.timingSafeEqual(expected, got) ? u : null;
}

core.post('/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const key = `${req.ip}|${email}`;
  throttle(key);
  const u = get('SELECT * FROM users WHERE email = ?', [email]);
  if (!u || !u.active || !verifyPassword(password, u.password_hash)) {
    failAttempt(key);
    audit(u?.id, 'auth.login_failed', 'user', u?.id, { email }, req.ip);
    throw bad('Email or password is incorrect');
  }
  attempts.delete(key);
  if (u.totp_enabled) return res.json({ mfa_required: true, mfa_token: mfaToken(u) });
  startSession(req, res, u);
});

core.post('/auth/mfa', (req, res) => {
  const u = readMfaToken(req.body?.mfa_token);
  if (!u) throw new HttpError(401, 'Your sign-in timed out. Enter your password again.');
  const key = `${req.ip}|mfa|${u.id}`;
  throttle(key);
  const code = String(req.body?.code || '').trim();
  const secret = decrypt<string>(u.totp_secret_enc);
  const step = secret ? verifyTotp(secret, code, u.totp_last_step) : null;
  if (step != null) run('UPDATE users SET totp_last_step = ? WHERE id = ?', [step, u.id]);
  else {
    const left = /^\d{6}$/.test(code.replace(/\s/g, '')) ? null : useRecoveryCode(u.totp_recovery, code);
    if (left == null) {
      failAttempt(key);
      audit(u.id, 'auth.mfa_failed', 'user', u.id, null, req.ip);
      throw bad('That code is not valid. Check the time on your phone and try again.');
    }
    run('UPDATE users SET totp_recovery = ? WHERE id = ?', [left, u.id]);
    audit(u.id, 'auth.mfa_recovery_used', 'user', u.id, { remaining: recoveryLeft(left) }, req.ip);
  }
  attempts.delete(key);
  startSession(req, res, u);
});

// ---------- two-step setup (signed-in user) ----------
core.get('/auth/mfa', requireAuth, (req, res) => {
  const u = get('SELECT totp_enabled, totp_recovery FROM users WHERE id = ?', [req.user!.id]);
  res.json({ enabled: !!u.totp_enabled, recovery_left: recoveryLeft(u.totp_recovery), required: !!getSetting('require_mfa', false) });
});
core.post('/auth/mfa/setup', requireAuth, async (req, res) => {
  if (isDemoAccount(req.user!.email)) throw bad('Two-step sign-in is turned off for the shared demo accounts. Create your own user to try it.');
  const u = get('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (u.totp_enabled) throw bad('Two-step sign-in is already on. Turn it off first to set up a new phone.');
  const secret = newTotpSecret();
  run('UPDATE users SET totp_secret_enc = ?, totp_last_step = NULL WHERE id = ?', [encrypt(secret), u.id]);
  const uri = otpauthUri(secret, u.email, `${getSetting('firm_name', 'Earendil')} CRM`);
  res.json({ secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: await QRCode.toString(uri, { type: 'svg', margin: 1, width: 192 }) });
});
core.post('/auth/mfa/enable', requireAuth, (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (u.totp_enabled) throw bad('Two-step sign-in is already on');
  const secret = decrypt<string>(u.totp_secret_enc);
  if (!secret) throw bad('Start the setup again');
  const step = verifyTotp(secret, String(req.body?.code || ''));
  if (step == null) throw bad('That code is not valid. Enter the 6-digit code currently shown in the app.');
  const rc = newRecoveryCodes();
  run('UPDATE users SET totp_enabled = 1, totp_last_step = ?, totp_recovery = ? WHERE id = ?', [step, rc.stored, u.id]);
  audit(u.id, 'auth.mfa_enabled', 'user', u.id, null, req.ip);
  res.json({ recovery_codes: rc.codes, user: toSessionUser({ ...u, totp_enabled: 1 }) });
});
core.post('/auth/mfa/recovery-codes', requireAuth, (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (!u.totp_enabled) throw bad('Two-step sign-in is off');
  if (!verifyPassword(String(req.body?.password || ''), u.password_hash)) throw bad('Password is incorrect');
  const rc = newRecoveryCodes();
  run('UPDATE users SET totp_recovery = ? WHERE id = ?', [rc.stored, u.id]);
  audit(u.id, 'auth.mfa_recovery_regenerated', 'user', u.id, null, req.ip);
  res.json({ recovery_codes: rc.codes });
});
core.post('/auth/mfa/disable', requireAuth, (req, res) => {
  const u = get('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (!verifyPassword(String(req.body?.password || ''), u.password_hash)) throw bad('Password is incorrect');
  run('UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, totp_last_step = NULL, totp_recovery = NULL WHERE id = ?', [u.id]);
  audit(u.id, 'auth.mfa_disabled', 'user', u.id, null, req.ip);
  res.json({ ok: true });
});

core.post('/auth/logout', (req, res) => {
  const cookie = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(SESSION_COOKIE + '='));
  if (cookie) run('DELETE FROM sessions WHERE token_hash = ?', [sha256(decodeURIComponent(cookie.split('=')[1]))]);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

core.get('/auth/me', (req, res) => res.json({ user: req.user ?? null }));
core.get('/auth/demo', (_req, res) => res.json(DEMO ? { demo: true, password: DEMO_PASSWORD, accounts: DEMO_ACCOUNTS } : { demo: false }));

core.post('/auth/password', requireAuth, (req, res) => {
  if (DEMO) throw bad('Password changes are turned off in the demo so every visitor can sign in.');
  const u = get('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (!verifyPassword(String(req.body?.current || ''), u.password_hash)) throw bad('Current password is incorrect');
  const err = validatePassword(req.body?.next);
  if (err) throw bad(err);
  run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hashPassword(req.body.next), u.id]);
  audit(u.id, 'auth.password_changed', 'user', u.id, null, req.ip);
  res.json({ ok: true });
});

// ---------- meta ----------
core.get('/meta', requireAuth, (_req, res) => {
  res.json({
    entityTypes: C.ENTITY_TYPES, companyTypes: C.COMPANY_TYPES, taskStatuses: C.TASK_STATUSES, paymentStatuses: C.PAYMENT_STATUSES,
    leadStatuses: C.LEAD_STATUSES, leadSources: C.LEAD_SOURCES, regSteps: C.REG_STEPS, regStepStatuses: C.REG_STEP_STATUSES,
    gstStatuses: C.GST_STATUSES, gstNatures: C.GST_NATURES, gstReturnTypes: C.GST_RETURN_TYPES,
    complianceItems: C.COMPLIANCE_ITEMS, overallStatuses: C.OVERALL_STATUSES, clientStages: C.CLIENT_STAGES,
    permissions: C.PERMISSIONS, reminderTypes: C.REMINDER_TYPES, templateVariables: TEMPLATE_VARIABLES,
    users: all('SELECT id, name, role, designation, active FROM users ORDER BY active DESC, name'),
    referralSources: all('SELECT id, name, active FROM referral_sources ORDER BY sort, name'),
    taskTypes: all('SELECT id, name, category, auto_kind, auto_target, auto_value, client_flags, active FROM task_types ORDER BY category, name'),
    fyList: fyList(), currentFy: fyOf(), trackerFy: trackerFy(), today: today(),
    firmName: getSetting('firm_name', 'Earendil'),
    demo: DEMO ? { password: DEMO_PASSWORD, accounts: DEMO_ACCOUNTS } : null,
    messaging: {
      mode: getSetting('messaging_mode', 'simulate'),
      channels: (get<{ n: number }>('SELECT COUNT(*) AS n FROM channels WHERE active = 1') || { n: 0 }).n,
    },
  });
});

// ---------- global search (lead code, client, PAN, GSTIN, task ref) ----------
core.get('/search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ results: [] });
  const like = `%${q}%`;
  const cs = clientScope(req), ls = leadScope(req), ts = taskScope(req);
  const clients = all(`SELECT c.id, c.name, c.lead_code, c.entity_type, c.status FROM clients c
    WHERE (c.name LIKE ? OR c.lead_code LIKE ? OR c.pan LIKE ? OR c.gstin LIKE ? OR c.cin LIKE ? OR c.poc_mobile LIKE ? OR c.poc_name LIKE ?) AND ${cs.sql}
    ORDER BY c.lead_code = ? DESC, c.name LIMIT 8`, [like, like, like, like, like, like, like, ...cs.params, q.toUpperCase()]);
  const leads = all(`SELECT l.id, l.name, l.lead_code, l.status, l.source FROM leads l
    WHERE (l.name LIKE ? OR l.lead_code LIKE ? OR l.mobile LIKE ? OR l.email LIKE ?) AND ${ls.sql}
    ORDER BY l.lead_code = ? DESC, l.id DESC LIMIT 6`, [like, like, like, like, ...ls.params, q.toUpperCase()]);
  const tasks = all(`SELECT t.id, t.reference_no, t.nature_of_work, t.status, c.name AS client_name, c.lead_code FROM tasks t
    LEFT JOIN clients c ON c.id = t.client_id WHERE (t.reference_no LIKE ? OR t.invoice_no LIKE ? OR t.srn LIKE ?) AND ${ts.sql} LIMIT 6`,
    [like, like, like, ...ts.params]);
  res.json({ clients, leads, tasks });
});

// ---------- home overview ----------
core.get('/overview', requireAuth, (req, res) => {
  const ts = taskScope(req), ls = leadScope(req);
  const me = req.user!.id;
  const t = today();
  const mine = all(`SELECT t.id, t.reference_no, t.nature_of_work, t.status, t.due_date, t.client_id, t.lead_id,
      COALESCE(c.name, l.name) AS client_name, COALESCE(c.lead_code, l.lead_code) AS lead_code
    FROM tasks t LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id
    WHERE t.assignee_id = ? AND t.status != 'Completed' ORDER BY t.due_date IS NULL, t.due_date LIMIT 50`, [me]);
  const counts = get(`SELECT
      SUM(t.status != 'Completed') AS open,
      SUM(t.status != 'Completed' AND t.due_date < ?) AS overdue,
      SUM(t.status != 'Completed' AND t.due_date BETWEEN ? AND date(?, '+7 days')) AS due_week,
      SUM(t.status = 'Docs not received') AS docs_pending,
      SUM(t.payment_status = 'Invoice not shared') AS invoice_not_shared,
      SUM(t.payment_status = 'Invoice shared – payment pending') AS payment_pending,
      SUM(CASE WHEN t.payment_status = 'Invoice shared – payment pending' THEN COALESCE(t.invoice_amount, 0) ELSE 0 END) AS outstanding_amount
    FROM tasks t WHERE ${ts.sql}`, [t, t, t, ...ts.params]);
  const leads = get(`SELECT SUM(l.status = 'New') AS new, SUM(l.status = 'Assigned') AS assigned,
      SUM(l.created_at >= datetime('now','-7 days')) AS last7 FROM leads l WHERE ${ls.sql}`, ls.params);
  const newLeads = all(`SELECT l.id, l.lead_code, l.name, l.source, l.service_required, l.created_at FROM leads l
    WHERE l.status = 'New' AND ${ls.sql} ORDER BY l.id DESC LIMIT 8`, ls.params);
  const workload = can(req.user, 'view_all') ? all(`SELECT u.id, u.name,
      SUM(t.status != 'Completed') AS open, SUM(t.status != 'Completed' AND t.due_date < ?) AS overdue
    FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id WHERE u.active = 1 GROUP BY u.id ORDER BY open DESC`, [t]) : [];
  res.json({ mine, counts, leads, newLeads, workload });
});

// ---------- users & rights (admin) ----------
const userOut = (u: any) => ({ id: u.id, name: u.name, email: u.email, mobile: u.mobile, role: u.role, designation: u.designation,
  permissions: JSON.parse(u.permissions || '[]'), reporting_to: u.reporting_to, active: u.active, last_login_at: u.last_login_at,
  must_change_password: u.must_change_password, created_at: u.created_at, mfa_enabled: !!u.totp_enabled });

core.get('/users', requireAuth, requireAdmin, (_req, res) => {
  res.json({ users: all('SELECT * FROM users ORDER BY role, name').map(userOut), limits: { admins: C.MAX_ADMINS, users: C.MAX_USERS } });
});

function checkLimits(role: string, excludeId?: number) {
  const n = get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = ? AND active = 1 AND id != ?`, [role, excludeId ?? -1])!.n;
  if (role === 'admin' && n >= C.MAX_ADMINS) throw bad(`Only ${C.MAX_ADMINS} admin logins are allowed`);
  if (role === 'user' && n >= C.MAX_USERS) throw bad(`Only ${C.MAX_USERS} user logins are allowed. Deactivate a user first.`);
}
const cleanPerms = (p: unknown) => (Array.isArray(p) ? p.filter((k) => C.PERMISSIONS.some((x) => x.key === k)) : C.DEFAULT_USER_PERMISSIONS);

core.post('/users', requireAuth, requireAdmin, (req, res) => {
  const b = req.body || {};
  const role = b.role === 'admin' ? 'admin' : 'user';
  if (!str(b.name) || !str(b.email)) throw bad('Name and email are required');
  const pwErr = validatePassword(b.password);
  if (pwErr) throw bad(pwErr);
  checkLimits(role);
  const id = insert('users', { name: str(b.name, 100), email: String(b.email).trim().toLowerCase(), mobile: str(b.mobile, 20), role,
    designation: str(b.designation, 80), permissions: JSON.stringify(cleanPerms(b.permissions)), reporting_to: int(b.reporting_to),
    password_hash: hashPassword(b.password), must_change_password: 1 });
  audit(req.user!.id, 'user.create', 'user', id, { role, email: b.email }, req.ip);
  res.status(201).json({ user: userOut(get('SELECT * FROM users WHERE id = ?', [id])) });
});

core.patch('/users/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = get('SELECT * FROM users WHERE id = ?', [id]);
  if (!u) throw notFound('User');
  const b = req.body || {};
  if (DEMO && u.id <= 8 && (b.password || b.active === false || b.active === 0 || (b.email && b.email !== u.email)))
    throw bad('Demo accounts cannot be deactivated, renamed or given a new password. Create a new user to try this.');
  const role = b.role === undefined ? u.role : b.role === 'admin' ? 'admin' : 'user';
  const active = b.active === undefined ? u.active : bool(b.active);
  if ((role !== u.role || (active && !u.active)) && active) checkLimits(role, id);
  if (id === req.user!.id && (role !== 'admin' || !active)) throw bad('You cannot remove your own admin access');
  update('users', id, { name: str(b.name, 100), mobile: str(b.mobile, 20), designation: str(b.designation, 80), role, active,
    reporting_to: int(b.reporting_to), permissions: b.permissions !== undefined ? JSON.stringify(cleanPerms(b.permissions)) : undefined,
    email: b.email ? String(b.email).trim().toLowerCase() : undefined });
  if (!active) run('DELETE FROM sessions WHERE user_id = ?', [id]);
  audit(req.user!.id, 'user.update', 'user', id, { role, active, permissions: b.permissions }, req.ip);
  res.json({ user: userOut(get('SELECT * FROM users WHERE id = ?', [id])) });
});

core.post('/users/:id/reset-password', requireAuth, requireAdmin, (req, res) => {
  if (DEMO) throw bad('Password resets are turned off in the demo.');
  const id = Number(req.params.id);
  const err = validatePassword(req.body?.password);
  if (err) throw bad(err);
  if (!get('SELECT id FROM users WHERE id = ?', [id])) throw notFound('User');
  run('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', [hashPassword(req.body.password), id]);
  run('DELETE FROM sessions WHERE user_id = ?', [id]);
  audit(req.user!.id, 'user.reset_password', 'user', id, null, req.ip);
  res.json({ ok: true });
});

core.post('/users/:id/reset-mfa', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM users WHERE id = ?', [id])) throw notFound('User');
  run('UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, totp_last_step = NULL, totp_recovery = NULL WHERE id = ?', [id]);
  run('DELETE FROM sessions WHERE user_id = ?', [id]);
  audit(req.user!.id, 'user.reset_mfa', 'user', id, null, req.ip);
  res.json({ ok: true });
});

// ---------- configurable lists & settings (admin) ----------
core.post('/referral-sources', requireAuth, requireAdmin, (req, res) => {
  const name = str(req.body?.name, 80);
  if (!name) throw bad('Name is required');
  const id = insert('referral_sources', { name, sort: (get<{ m: number }>('SELECT COALESCE(MAX(sort),0) m FROM referral_sources')!.m) + 1 });
  res.status(201).json({ id });
});
core.patch('/referral-sources/:id', requireAuth, requireAdmin, (req, res) => {
  update('referral_sources', Number(req.params.id), { name: str(req.body?.name, 80) ?? undefined, active: bool(req.body?.active) });
  res.json({ ok: true });
});

core.post('/task-types', requireAuth, requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!str(b.name)) throw bad('Name is required');
  const id = insert('task_types', { name: str(b.name, 120), category: str(b.category, 60) || 'Other', auto_kind: str(b.auto_kind, 20),
    auto_target: str(b.auto_target, 40), auto_value: str(b.auto_value, 80), client_flags: JSON.stringify(Array.isArray(b.client_flags) ? b.client_flags : []) });
  res.status(201).json({ id });
});
core.patch('/task-types/:id', requireAuth, requireAdmin, (req, res) => {
  const b = req.body || {};
  update('task_types', Number(req.params.id), { name: str(b.name, 120) ?? undefined, category: str(b.category, 60) ?? undefined,
    auto_kind: b.auto_kind === undefined ? undefined : str(b.auto_kind, 20), auto_target: b.auto_target === undefined ? undefined : str(b.auto_target, 40),
    auto_value: b.auto_value === undefined ? undefined : str(b.auto_value, 80), active: bool(b.active),
    client_flags: Array.isArray(b.client_flags) ? JSON.stringify(b.client_flags) : undefined });
  res.json({ ok: true });
});

core.get('/settings', requireAuth, requireAdmin, (_req, res) => {
  res.json({
    firm_name: getSetting('firm_name', 'Earendil'),
    tracker_fy: trackerFy(),
    lead_code_format: { ...DEFAULT_LEAD_CODE_FORMAT, ...getSetting('lead_code_format', {}) },
    messaging_mode: getSetting('messaging_mode', 'simulate'),
    auto_reminders: autoSettings(),
    auto_reminders_last_run: getSetting('auto_reminders_last_run', null),
    inbound_email_key: getSetting('inbound_email_key', ''),
    whatsapp_verify_token: getSetting('whatsapp_verify_token', ''),
    require_mfa: !!getSetting('require_mfa', false),
  });
});
core.put('/settings', requireAuth, requireAdmin, (req, res) => {
  const b = req.body || {};
  if (b.firm_name !== undefined) setSetting('firm_name', String(b.firm_name).slice(0, 80));
  if (b.tracker_fy !== undefined) { if (!/^\d{4}-\d{2}$/.test(b.tracker_fy)) throw bad('Invalid FY'); setSetting('tracker_fy', b.tracker_fy); }
  if (b.lead_code_format) {
    const f = b.lead_code_format;
    if (!/^[A-Z]{1,5}$/.test(f.prefix || '')) throw bad('Lead code prefix must be 1–5 capital letters');
    if (!['continuous', 'monthly', 'yearly'].includes(f.reset)) throw bad('Invalid serial reset');
    setSetting('lead_code_format', { prefix: f.prefix, reset: f.reset, digits: Math.min(6, Math.max(3, Number(f.digits) || 4)) });
  }
  if (b.messaging_mode !== undefined) setSetting('messaging_mode', b.messaging_mode === 'live' ? 'live' : 'simulate');
  if (b.auto_reminders) {
    const a = b.auto_reminders;
    setSetting('auto_reminders', {
      enabled: !!a.enabled, channels: (a.channels || []).filter((c: string) => ['whatsapp', 'email'].includes(c)),
      due_days_before: (a.due_days_before || []).map(Number).filter((n: number) => n >= 0 && n <= 60),
      docs_every_days: Math.max(1, Number(a.docs_every_days) || 3), payment_every_days: Math.max(1, Number(a.payment_every_days) || 7),
      dsc_expiry_days_before: Math.max(1, Number(a.dsc_expiry_days_before) || 30), run_hour: Math.min(23, Math.max(0, Number(a.run_hour) || 10)),
    });
  }
  if (b.inbound_email_key !== undefined) setSetting('inbound_email_key', String(b.inbound_email_key));
  if (b.whatsapp_verify_token !== undefined) setSetting('whatsapp_verify_token', String(b.whatsapp_verify_token));
  if (b.require_mfa !== undefined) {
    if (b.require_mfa && !get('SELECT totp_enabled FROM users WHERE id = ?', [req.user!.id])?.totp_enabled && !isDemoAccount(req.user!.email))
      throw bad('Turn on two-step sign-in for your own account before requiring it for everyone');
    setSetting('require_mfa', !!b.require_mfa);
  }
  audit(req.user!.id, 'settings.update', 'settings', null, Object.keys(b), req.ip);
  res.json({ ok: true });
});

core.get('/audit', requireAuth, requireAdmin, (req, res) => {
  const action = str(req.query.action);
  const pg = paginate(req, 500);
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log a ${action ? 'WHERE a.action LIKE ?' : ''}`, action ? [action + '%'] : [])!.n;
  const rows = all(`SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
    ${action ? 'WHERE a.action LIKE ?' : ''} ORDER BY a.id DESC LIMIT ? OFFSET ?`, action ? [action + '%', pg.limit, pg.offset] : [pg.limit, pg.offset]);
  res.json({ rows, total, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(total / pg.limit)) });
});

