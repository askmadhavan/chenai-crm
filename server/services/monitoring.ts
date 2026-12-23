// Built-in error monitoring: every unexpected server error is stored with its stack; admins get one email per
// new kind of error per hour. /api/health is for uptime monitors; the System page shows the rest.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import { all, DATA_DIR, DB_PATH, get, getSetting, insert, run } from '../db.ts';
import { setErrorLogger } from '../http.ts';
import { sendInternalEmail } from './messaging.ts';
import { BACKUP_DIR } from './backup.ts';

const started = Date.now();
const lastAlert = new Map<string, number>();

export function logError(err: any, req?: Request) {
  const message = String(err?.message || err).slice(0, 500);
  const stack = String(err?.stack || '').slice(0, 4000);
  const frame = stack.split('\n').find((l) => l.includes('/server/')) || stack.split('\n')[1] || '';
  const fingerprint = crypto.createHash('sha1').update(message.replace(/\d+/g, '#') + frame.trim()).digest('hex').slice(0, 12);
  insert('error_log', { method: req?.method ?? null, path: req?.originalUrl?.split('?')[0]?.slice(0, 200) ?? null, message, stack, user_id: req?.user?.id ?? null, fingerprint });
  run(`DELETE FROM error_log WHERE at < datetime('now', '-90 days')`);
  const now = Date.now();
  if ((lastAlert.get(fingerprint) ?? 0) > now - 3600_000) return;
  lastAlert.set(fingerprint, now);
  const firm = getSetting('firm_name', 'Earendil');
  for (const a of all(`SELECT email FROM users WHERE role = 'admin' AND active = 1`))
    void sendInternalEmail(a.email, `[${firm} CRM] Server error: ${message.slice(0, 80)}`,
      `${req?.method ?? ''} ${req?.originalUrl ?? ''}\n\n${message}\n\n${stack}\n\nSee Administration → System in the CRM for details.`).catch(() => null);
}
setErrorLogger(logError);
process.on('unhandledRejection', (e) => { console.error('[unhandledRejection]', e); try { logError(e); } catch { /* ignore */ } });

export function health() {
  let db = 'ok';
  try { get('SELECT 1'); } catch (e: any) { db = e.message; }
  return { ok: db === 'ok', db, uptime_s: Math.round((Date.now() - started) / 1000), time: new Date().toISOString(),
    version: process.env.npm_package_version || '1.0.0', node: process.version };
}

function dirSize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) { try { const st = fs.statSync(path.join(dir, f)); if (st.isFile()) n += st.size; } catch { /* gone */ } }
  return n;
}

export function systemStatus() {
  const backups = BACKUP_DIR;
  const newest = fs.existsSync(backups) ? fs.readdirSync(backups).filter((f) => /^crm-\d{8}-\d{4}\.db$/.test(f)).sort().at(-1) : undefined;
  return {
    health: health(),
    errors: all(`SELECT fingerprint, MAX(message) AS message, MAX(path) AS path, COUNT(*) AS count, MAX(at) AS last_at, MIN(at) AS first_at
      FROM error_log WHERE at >= datetime('now', '-30 days') GROUP BY fingerprint ORDER BY last_at DESC LIMIT 50`),
    errors_24h: get<{ n: number }>(`SELECT COUNT(*) AS n FROM error_log WHERE at >= datetime('now', '-1 day')`)!.n,
    webhooks: get(`SELECT COALESCE(SUM(status = 'pending'), 0) AS pending, COALESCE(SUM(status = 'failed'), 0) AS failed,
      COALESCE(SUM(status = 'sent' AND delivered_at >= datetime('now', '-1 day')), 0) AS sent_24h FROM webhook_deliveries`),
    jobs: { daily_last_run: getSetting('daily_jobs_last_run', null), auto_reminders_last_run: getSetting('auto_reminders_last_run', null),
      scheduler: process.env.CRM_DISABLE_SCHEDULER ? 'disabled' : 'running' },
    storage: { database_bytes: ['', '-wal'].reduce((n, x) => n + (fs.existsSync(DB_PATH + x) ? fs.statSync(DB_PATH + x).size : 0), 0), documents_bytes: dirSize(path.join(DATA_DIR, 'documents')),
      last_backup: newest ? { file: newest, at: fs.statSync(path.join(backups, newest)).mtime.toISOString() } : null },
    counts: get(`SELECT (SELECT COUNT(*) FROM clients) AS clients, (SELECT COUNT(*) FROM tasks) AS tasks, (SELECT COUNT(*) FROM invoices) AS invoices,
      (SELECT COUNT(*) FROM users WHERE active = 1) AS users, (SELECT COUNT(*) FROM portal_users WHERE active = 1) AS portal_users`),
  };
}
export const errorDetail = (fingerprint: string) => all('SELECT * FROM error_log WHERE fingerprint = ? ORDER BY id DESC LIMIT 20', [fingerprint]);
