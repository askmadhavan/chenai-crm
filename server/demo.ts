// Demo mode (CRM_DEMO=1): used for the public Vercel demo.
// - Database lives in temporary storage and is rebuilt from the deterministic demo dataset on each cold start.
// - Sign-in tokens are signed (stateless) so a session stays valid on any server instance.
// - Password changes are disabled so one visitor cannot lock others out of the shared demo accounts.
import crypto from 'node:crypto';

export const DEMO = process.env.CRM_DEMO === '1';
export const DEMO_PASSWORD = process.env.CRM_DEMO_PASSWORD || 'Demo@1234';
export const DEMO_ACCOUNTS = [
  { role: 'Administrator', email: 'admin@earendil.local' },
  { role: 'Senior associate', email: 'divya@earendil.local' },
  { role: 'Associate', email: 'arjun@earendil.local' },
];

const SECRET = process.env.CRM_SESSION_SECRET || 'earendil-demo-session-secret-change-me';
if (DEMO && !process.env.CRM_SESSION_SECRET) console.warn('[demo] CRM_SESSION_SECRET is not set; using a built-in value. Set it in Vercel env vars.');

const sign = (payload: string) => crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');

export function signedSessionToken(userId: number, days: number) {
  const payload = `${userId}.${Date.now() + days * 86400_000}`;
  return `s1.${payload}.${sign(payload)}`;
}

/** Returns the user id for a valid, unexpired signed token, else null. */
export function verifySessionToken(token: string): number | null {
  const m = /^s1\.(\d+)\.(\d+)\.([A-Za-z0-9_-]+)$/.exec(token);
  if (!m) return null;
  const payload = `${m[1]}.${m[2]}`;
  const expected = Buffer.from(sign(payload));
  const got = Buffer.from(m[3]);
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return null;
  if (Number(m[2]) < Date.now()) return null;
  return Number(m[1]);
}
