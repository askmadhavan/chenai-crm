// Admin: API keys, outbound webhooks, system status. Public: /api/health and /api/docs.
import { Router } from 'express';
import crypto from 'node:crypto';
import { all, get, getSetting, insert, run, setSetting } from '../db.ts';
import { bad, notFound, requireAdmin, requireAuth } from '../http.ts';
import { audit, encrypt, sha256 } from '../services/security.ts';
import { WEBHOOK_EVENTS, deliverWebhooks } from '../services/events.ts';
import { errorDetail, health, systemStatus } from '../services/monitoring.ts';
import { API_DOCS_HTML } from './api-docs.ts';
import { readiness } from '../services/readiness.ts';
import { BACKUP_DIR, backupPath, listBackups, runBackup } from '../services/backup.ts';

export const integrations = Router();

integrations.get('/health', (_req, res) => { const h = health(); res.status(h.ok ? 200 : 503).json(h); });
integrations.get('/docs', (_req, res) => res.type('html').send(API_DOCS_HTML(WEBHOOK_EVENTS)));

const admin = Router();
admin.use(requireAuth, requireAdmin);

// ---------- API keys ----------
admin.get('/api-keys', (_req, res) => {
  res.json({ rows: all(`SELECT k.id, k.name, k.prefix, k.scope, k.last_used_at, k.revoked_at, k.created_at, u.name AS user_name
    FROM api_keys k JOIN users u ON u.id = k.user_id ORDER BY k.revoked_at IS NOT NULL, k.id DESC`) });
});
admin.post('/api-keys', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  if (!name) throw bad('Name the key after the system that will use it');
  const scope = req.body?.scope === 'write' ? 'write' : 'read';
  const key = `crm_${crypto.randomBytes(24).toString('base64url')}`;
  const id = insert('api_keys', { name, prefix: key.slice(0, 10), key_hash: sha256(key), user_id: req.user!.id, scope });
  audit(req.user!.id, 'api_key.create', 'api_key', id, { name, scope }, req.ip);
  res.status(201).json({ id, key, scope });
});
admin.delete('/api-keys/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM api_keys WHERE id = ?', [id])) throw notFound('API key');
  run(`UPDATE api_keys SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`, [id]);
  audit(req.user!.id, 'api_key.revoke', 'api_key', id, null, req.ip);
  res.json({ ok: true });
});

// ---------- webhooks ----------
const validUrl = (u: unknown) => {
  try { const x = new URL(String(u)); if (!['https:', 'http:'].includes(x.protocol)) throw 0; return x.toString(); } catch { throw bad('Enter a valid http(s) URL'); }
};
const cleanEvents = (e: unknown) => (Array.isArray(e) ? e.filter((x) => x === '*' || (WEBHOOK_EVENTS as readonly string[]).includes(x)) : []);
admin.get('/webhooks', (_req, res) => {
  res.json({ events: WEBHOOK_EVENTS, rows: all(`SELECT e.id, e.url, e.events, e.active, e.created_at,
      (SELECT COUNT(*) FROM webhook_deliveries d WHERE d.endpoint_id = e.id AND d.status = 'failed') AS failed,
      (SELECT MAX(delivered_at) FROM webhook_deliveries d WHERE d.endpoint_id = e.id) AS last_delivered
    FROM webhook_endpoints e ORDER BY e.id`).map((r) => ({ ...r, events: JSON.parse(r.events) })) });
});
admin.post('/webhooks', (req, res) => {
  const url = validUrl(req.body?.url);
  const secret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
  const id = insert('webhook_endpoints', { url, events: JSON.stringify(cleanEvents(req.body?.events)), secret_enc: encrypt(secret) });
  audit(req.user!.id, 'webhook.create', 'webhook', id, { url }, req.ip);
  res.status(201).json({ id, secret });
});
admin.patch('/webhooks/:id', (req, res) => {
  const id = Number(req.params.id);
  const e = get('SELECT * FROM webhook_endpoints WHERE id = ?', [id]);
  if (!e) throw notFound('Webhook');
  run('UPDATE webhook_endpoints SET url = ?, events = ?, active = ? WHERE id = ?', [
    req.body?.url === undefined ? e.url : validUrl(req.body.url), req.body?.events === undefined ? e.events : JSON.stringify(cleanEvents(req.body.events)),
    req.body?.active === undefined ? e.active : req.body.active ? 1 : 0, id]);
  res.json({ ok: true });
});
admin.delete('/webhooks/:id', (req, res) => {
  run('DELETE FROM webhook_endpoints WHERE id = ?', [Number(req.params.id)]);
  audit(req.user!.id, 'webhook.delete', 'webhook', Number(req.params.id), null, req.ip);
  res.json({ ok: true });
});
admin.post('/webhooks/:id/test', async (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT 1 FROM webhook_endpoints WHERE id = ?', [id])) throw notFound('Webhook');
  const did = insert('webhook_deliveries', { endpoint_id: id, event: 'ping', payload: JSON.stringify({ id: crypto.randomUUID(), event: 'ping', created_at: new Date().toISOString(), data: { message: 'Test delivery from the CRM' } }) });
  await deliverWebhooks();
  res.json(get('SELECT id, status, response_code, error, attempts FROM webhook_deliveries WHERE id = ?', [did]));
});
admin.get('/webhooks/deliveries', (req, res) => {
  res.json({ rows: all(`SELECT d.id, d.endpoint_id, e.url, d.event, d.status, d.attempts, d.response_code, d.error, d.created_at, d.delivered_at, d.next_attempt_at
    FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id ${req.query.status ? 'WHERE d.status = ?' : ''} ORDER BY d.id DESC LIMIT 100`,
    req.query.status ? [String(req.query.status)] : []) });
});
admin.post('/webhooks/deliveries/:id/retry', async (req, res) => {
  run(`UPDATE webhook_deliveries SET status = 'pending', attempts = 0, next_attempt_at = datetime('now') WHERE id = ?`, [Number(req.params.id)]);
  await deliverWebhooks();
  res.json(get('SELECT id, status, response_code, error FROM webhook_deliveries WHERE id = ?', [Number(req.params.id)]));
});

// ---------- system ----------
admin.get('/system', (_req, res) => res.json(systemStatus()));
admin.get('/system/errors/:fp', (req, res) => res.json({ rows: errorDetail(String(req.params.fp)) }));
admin.delete('/system/errors', (req, res) => { run('DELETE FROM error_log'); audit(req.user!.id, 'system.errors_cleared', 'system', null, null, req.ip); res.json({ ok: true }); });

// ---------- go-live checklist & backups ----------
admin.get('/readiness', (req, res) => res.json(readiness(req)));
admin.get('/backups', (_req, res) => res.json({ rows: listBackups(), last: getSetting('backup_last_result', null), dir: BACKUP_DIR }));
admin.post('/backups', (req, res) => {
  const r = runBackup();
  setSetting('backup_last_result', { ok: true, at: new Date().toISOString(), file: r.file, bytes: r.bytes });
  audit(req.user!.id, 'system.backup', 'system', null, { file: r.file }, req.ip);
  res.status(201).json(r);
});
admin.get('/backups/:file', (req, res) => {
  const p = backupPath(String(req.params.file));
  if (!p) throw notFound('Backup');
  audit(req.user!.id, 'system.backup_download', 'system', null, { file: req.params.file }, req.ip);
  res.download(p, String(req.params.file));
});

integrations.use('/integrations', admin);
