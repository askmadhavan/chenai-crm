import type { Request, Response, NextFunction } from 'express';
import { get, getSetting, run } from './db.ts';
import { sha256 } from './services/security.ts';
import { DEMO, DEMO_ACCOUNTS, verifySessionToken } from './demo.ts';
import type { PermissionKey } from './constants.ts';

export interface SessionUser {
  id: number; name: string; email: string; role: 'admin' | 'user'; permissions: PermissionKey[]; must_change_password: number;
  mfa_enabled: boolean;
  /** Firm requires two-step sign-in and this user has not set it up yet: only the setup endpoints are reachable. */
  mfa_setup_required: boolean;
}
declare global {
  namespace Express { interface Request { user?: SessionUser } }
}

export class HttpError extends Error {
  status: number; details?: unknown;
  constructor(status: number, message: string, details?: unknown) { super(message); this.status = status; this.details = details; }
}
export const bad = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const notFound = (what = 'Record') => new HttpError(404, `${what} not found`);
export const forbidden = (msg = 'You do not have permission for this action') => new HttpError(403, msg);

export const SESSION_COOKIE = 'crm_session';
export const SESSION_DAYS = 7;

function parseCookies(header?: string) {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function loadUser(req: Request, _res: Response, next: NextFunction) {
  // Public API: "Authorization: Bearer crm_…" acts as the key's owner. Read-only keys may only GET.
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const key = auth.slice(7).trim();
    const row = get(`SELECT k.id AS key_id, k.scope, u.* FROM api_keys k JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = ? AND k.revoked_at IS NULL AND u.active = 1`, [sha256(key)]);
    if (!row) return next(new HttpError(401, 'Invalid or revoked API key'));
    if (row.scope !== 'write' && !['GET', 'HEAD'].includes(req.method)) return next(new HttpError(403, 'This API key is read-only'));
    run(`UPDATE api_keys SET last_used_at = datetime('now') WHERE id = ?`, [row.key_id]);
    req.user = { ...toSessionUser(row), mfa_setup_required: false };
    (req as any).apiKeyId = row.key_id;
    return next();
  }
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) {
    const row = get(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND u.active = 1`, [sha256(token)]);
    if (row) req.user = toSessionUser(row);
    else if (DEMO) {
      // Demo: signed tokens work on every instance, even one that never saw the sign-in.
      const uid = verifySessionToken(token);
      const u = uid ? get('SELECT * FROM users WHERE id = ? AND active = 1', [uid]) : undefined;
      if (u) req.user = toSessionUser(u);
    }
  }
  next();
}

export const isDemoAccount = (email: string) => DEMO && DEMO_ACCOUNTS.some((a) => a.email === String(email).toLowerCase());

export function toSessionUser(row: any): SessionUser {
  const mfa = !!row.totp_enabled;
  return { id: row.id, name: row.name, email: row.email, role: row.role,
    permissions: row.role === 'admin' ? ['*' as PermissionKey] : JSON.parse(row.permissions || '[]'), must_change_password: row.must_change_password,
    mfa_enabled: mfa, mfa_setup_required: !mfa && !isDemoAccount(row.email) && !!getSetting('require_mfa', false) };
}

/** While two-step setup is pending, only sign-in/out, the setup endpoints and meta are allowed. */
export function enforceMfaSetup(req: Request, _res: Response, next: NextFunction) {
  if (!req.user?.mfa_setup_required) return next();
  if (/^\/api\/(auth\/|meta$|portal\/|calendar\/|health$|docs$)/.test(req.originalUrl.split('?')[0])) return next();
  next(new HttpError(403, 'Set up two-step sign-in to continue', { code: 'mfa_setup_required' }));
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  next();
}
export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') return next(forbidden('Admin access required'));
  next();
}
export const can = (u: SessionUser | undefined, p: PermissionKey) => !!u && (u.role === 'admin' || u.permissions.includes(p));
export const requirePerm = (p: PermissionKey) => (req: Request, _res: Response, next: NextFunction) =>
  can(req.user, p) ? next() : next(forbidden());
export const assertPerm = (req: Request, p: PermissionKey) => { if (!can(req.user, p)) throw forbidden(); };

/** Row-level visibility for users without "view_all". Returns SQL fragment + params. */
export function taskScope(req: Request, alias = 't') {
  if (can(req.user, 'view_all')) return { sql: '1=1', params: [] as unknown[] };
  const id = req.user!.id;
  return { sql: `(${alias}.assignee_id = ? OR ${alias}.reporting_to_id = ? OR ${alias}.created_by = ?)`, params: [id, id, id] };
}
export function clientScope(req: Request, alias = 'c') {
  if (can(req.user, 'view_all')) return { sql: '1=1', params: [] as unknown[] };
  const id = req.user!.id;
  return {
    sql: `(${alias}.assigned_to = ? OR ${alias}.assigned_intern = ? OR ${alias}.itr_preparer = ? OR ${alias}.created_by = ?
          OR EXISTS (SELECT 1 FROM tasks st WHERE st.client_id = ${alias}.id AND (st.assignee_id = ? OR st.reporting_to_id = ?)))`,
    params: [id, id, id, id, id, id],
  };
}
export function leadScope(req: Request, alias = 'l') {
  if (can(req.user, 'view_all')) return { sql: '1=1', params: [] as unknown[] };
  const id = req.user!.id;
  return { sql: `(${alias}.assignee_id = ? OR ${alias}.created_by = ? OR EXISTS (SELECT 1 FROM tasks st WHERE st.lead_id = ${alias}.id AND st.assignee_id = ?))`, params: [id, id, id] };
}
export function assertClientVisible(req: Request, clientId: number) {
  const s = clientScope(req);
  if (!get(`SELECT 1 FROM clients c WHERE c.id = ? AND ${s.sql}`, [clientId, ...s.params])) throw notFound('Client');
}

/** Hook set by the monitoring service (avoids an import cycle). */
let logServerError: (err: any, req: Request) => void = () => {};
export const setErrorLogger = (fn: typeof logServerError) => { logServerError = fn; };

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  const msg = String(err?.message || err);
  if (/UNIQUE constraint failed/.test(msg)) return res.status(409).json({ error: 'A record with the same value already exists', details: msg });
  if (/cannot be edited|cannot be deleted/.test(msg)) return res.status(409).json({ error: msg.replace(/^.*?: /, '') });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  console.error(err);
  try { logServerError(err, _req); } catch { /* never let logging break the response */ }
  res.status(500).json({ error: 'Something went wrong on the server. The error has been logged.' });
}

// ---------- input helpers ----------
export const str = (v: unknown, max = 500) => (v === undefined ? undefined : v === null || v === '' ? null : String(v).trim().slice(0, max));
export const num = (v: unknown) => (v === undefined ? undefined : v === null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
export const int = (v: unknown) => { const n = num(v); return n == null ? n : Math.trunc(n); };
export const bool = (v: unknown) => (v === undefined ? undefined : v === true || v === 1 || v === '1' || v === 'true' || v === 'Yes' ? 1 : 0);
export const date = (v: unknown) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw bad(`Invalid date: ${v}`);
  return s;
};
export const oneOf = <T extends string>(v: unknown, list: readonly T[], field: string): T | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!list.includes(v as T)) throw bad(`${field} must be one of: ${list.join(', ')}`);
  return v as T;
};
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const DIN_RE = /^[0-9]{8}$/;
export const CIN_RE = /^[LUFlu][0-9]{5}[A-Za-z]{2}[0-9]{4}[A-Za-z]{3}[0-9]{6}$/;
export const LLPIN_RE = /^[A-Z]{3}-[0-9]{4}$/;

export function touchSession(token: string) {
  run(`UPDATE sessions SET expires_at = datetime('now', '+${SESSION_DAYS} days') WHERE token_hash = ?`, [sha256(token)]);
}

export function paginate(req: Request, fallback = 1000, max = 10000) {
  const has = req.query.page !== undefined || req.query.limit !== undefined;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(max, Math.max(1, Number(req.query.limit) || (has ? 50 : fallback)));
  return { has, page, limit, offset: (page - 1) * limit };
}

export function slicePage<T>(allRows: T[], req: Request, fallback = 10000) {
  const p = paginate(req, fallback);
  const total = allRows.length;
  const rows = p.has ? allRows.slice(p.offset, p.offset + p.limit) : allRows;
  return { rows, total, page: p.page, limit: p.limit, pages: Math.max(1, Math.ceil(total / p.limit)) };
}
