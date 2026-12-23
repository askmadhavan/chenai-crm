// One place where things that happen in the CRM fan out to:
//  - in-app notifications for the people concerned, and
//  - outbound webhooks (signed with HMAC-SHA256, retried with backoff) for integrations (Zapier, Make, Tally bridges…).
import crypto from 'node:crypto';
import { all, get, insert, run } from '../db.ts';
import { decrypt } from './security.ts';

export const WEBHOOK_EVENTS = [
  'client.created', 'lead.created', 'lead.assigned', 'task.created', 'task.assigned', 'task.completed',
  'invoice.created', 'invoice.cancelled', 'payment.received', 'quote.sent', 'quote.accepted', 'quote.declined',
  'portal.message', 'portal.upload',
] as const;
export type CrmEvent = (typeof WEBHOOK_EVENTS)[number];

/** In-app notification for each user (skips the actor and duplicates). */
export function notify(userIds: (number | null | undefined)[], n: { kind: string; title: string; body?: string | null; link?: string | null }, actorId?: number | null) {
  const ids = [...new Set(userIds.filter((x): x is number => !!x && x !== actorId))];
  for (const uid of ids) {
    if (!get('SELECT 1 FROM users WHERE id = ? AND active = 1', [uid])) continue;
    insert('notifications', { user_id: uid, kind: n.kind, title: n.title.slice(0, 200), body: n.body?.slice(0, 500) ?? null, link: n.link ?? null });
  }
}

/** Queue the event for every active webhook endpoint subscribed to it, then try delivering straight away. */
export function emit(event: CrmEvent, data: Record<string, unknown>) {
  const endpoints = all<{ id: number; events: string }>('SELECT id, events FROM webhook_endpoints WHERE active = 1');
  let queued = 0;
  for (const ep of endpoints) {
    const events: string[] = JSON.parse(ep.events || '[]');
    if (events.length && !events.includes(event) && !events.includes('*')) continue;
    const payload = JSON.stringify({ id: crypto.randomUUID(), event, created_at: new Date().toISOString(), data });
    insert('webhook_deliveries', { endpoint_id: ep.id, event, payload });
    queued++;
  }
  if (queued && process.env.CRM_WEBHOOKS_SYNC !== '1') setImmediate(() => { deliverWebhooks().catch(() => null); });
  return queued;
}

const BACKOFF_MIN = [1, 5, 30, 120, 360];
let delivering = false;
export async function deliverWebhooks(limit = 50) {
  if (delivering) return { sent: 0, failed: 0 };
  delivering = true;
  let sent = 0, failed = 0;
  try {
    const due = all(`SELECT d.*, e.url, e.secret_enc FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
      WHERE d.status = 'pending' AND d.next_attempt_at <= datetime('now') AND e.active = 1 ORDER BY d.id LIMIT ?`, [limit]);
    for (const d of due) {
      const secret = decrypt<string>(d.secret_enc) || '';
      const ts = Math.floor(Date.now() / 1000);
      const sig = crypto.createHmac('sha256', secret).update(`${ts}.${d.payload}`).digest('hex');
      let code: number | null = null, error: string | null = null;
      try {
        const r = await fetch(d.url, { method: 'POST', body: d.payload, signal: AbortSignal.timeout(10_000),
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'CRM-Webhooks/1.0', 'X-CRM-Event': d.event, 'X-CRM-Delivery': String(d.id),
            'X-CRM-Timestamp': String(ts), 'X-CRM-Signature': `sha256=${sig}` } });
        code = r.status;
        if (!r.ok) error = `HTTP ${r.status}`;
      } catch (e: any) { error = String(e?.message || e).slice(0, 300); }
      const attempts = d.attempts + 1;
      if (!error) {
        run(`UPDATE webhook_deliveries SET status = 'sent', attempts = ?, response_code = ?, error = NULL, delivered_at = datetime('now') WHERE id = ?`, [attempts, code, d.id]);
        sent++;
      } else if (attempts > BACKOFF_MIN.length) {
        run(`UPDATE webhook_deliveries SET status = 'failed', attempts = ?, response_code = ?, error = ? WHERE id = ?`, [attempts, code, error, d.id]);
        failed++;
      } else {
        run(`UPDATE webhook_deliveries SET attempts = ?, response_code = ?, error = ?, next_attempt_at = datetime('now', ?) WHERE id = ?`,
          [attempts, code, error, `+${BACKOFF_MIN[attempts - 1]} minutes`, d.id]);
      }
    }
  } finally { delivering = false; }
  return { sent, failed };
}

/** Verify a webhook as a receiver would (used in tests and documented for integrators). */
export function verifySignature(secret: string, timestamp: string, body: string, header: string) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return expected.length === header.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(header));
}
