import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, run } from '../db.ts';

// ---------- field encryption (AES-256-GCM) for portal credentials ----------
function loadKey(): Buffer {
  const env = process.env.CRM_ENCRYPTION_KEY;
  if (env) {
    const k = Buffer.from(env, 'base64');
    if (k.length !== 32) throw new Error('CRM_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
    return k;
  }
  const file = path.join(DATA_DIR, 'secret.key');
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
    console.warn(`[security] Generated encryption key at ${file}. Back it up — encrypted logins are unreadable without it.`);
  }
  return Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
}
const KEY = loadKey();
/** Keyed MAC for short-lived server-issued tokens (e.g. the pending two-step sign-in token). */
export const hmac = (data: string) => crypto.createHmac('sha256', KEY).update(data).digest('base64url');

export function encrypt(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decrypt<T = any>(blob: string | null | undefined): T | null {
  if (!blob) return null;
  const [v, iv, tag, data] = blob.split(':');
  if (v !== 'v1') throw new Error('Unknown cipher version');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  const out = Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  return JSON.parse(out);
}

/** Masked preview for a {username,password} credential — username partially shown, password never. */
export function maskCredential(blob: string | null | undefined) {
  if (!blob) return null;
  try {
    const c = decrypt<{ username?: string }>(blob);
    const u = c?.username || '';
    const shown = u.length <= 4 ? '•'.repeat(u.length) : u.slice(0, 2) + '•'.repeat(Math.max(2, u.length - 4)) + u.slice(-2);
    return { username: shown, password: '••••••••', set: true };
  } catch {
    return { username: '(unreadable)', password: '••••••••', set: true };
  }
}

// ---------- passwords (scrypt) ----------
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const h = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hash, 'base64');
  return expected.length === h.length && crypto.timingSafeEqual(h, expected);
}
export function validatePassword(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers';
  return null;
}

export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

// ---------- audit ----------
export function audit(userId: number | null | undefined, action: string, entity?: string, entityId?: number | null, detail?: unknown, ip?: string) {
  run('INSERT INTO audit_log (user_id, action, entity, entity_id, detail, ip) VALUES (?,?,?,?,?,?)', [
    userId ?? null, action, entity ?? null, entityId ?? null,
    detail === undefined ? null : typeof detail === 'string' ? detail : JSON.stringify(detail), ip ?? null,
  ]);
}
