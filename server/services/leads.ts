// Lead creation (manual, WhatsApp, email) — every path goes through createLead so every lead gets a code.
import { emit, notify } from './events.ts';
import { get, insert, run, tx } from '../db.ts';
import { newLeadCode } from './periods.ts';
import { audit } from './security.ts';

export interface LeadInput {
  name: string; mobile?: string | null; email?: string | null; service_required?: string | null;
  referred_by?: string | null; referred_by_detail?: string | null; notes?: string | null;
  source?: 'Manual' | 'WhatsApp' | 'Email'; source_ref?: string | null; assignee_id?: number | null; status?: string;
}

export function createLead(input: LeadInput, userId: number | null) {
  return tx(() => {
    const lead_code = newLeadCode();
    const id = insert('leads', {
      lead_code, name: input.name.trim(), mobile: input.mobile?.trim() || null, email: input.email?.trim().toLowerCase() || null,
      service_required: input.service_required || null, referred_by: input.referred_by || null,
      referred_by_detail: input.referred_by_detail || null, notes: input.notes || null,
      source: input.source || 'Manual', source_ref: input.source_ref || null,
      status: input.status || (input.assignee_id ? 'Assigned' : 'New'), assignee_id: input.assignee_id || null, created_by: userId,
    });
    run('INSERT INTO lead_history (lead_id, user_id, field, new_value, note) VALUES (?,?,?,?,?)',
      [id, userId, 'created', lead_code, `Lead created via ${input.source || 'Manual'}`]);
    audit(userId, 'lead.create', 'lead', id, { lead_code, source: input.source || 'Manual' });
    emit('lead.created', { id, lead_code, name: input.name, mobile: input.mobile ?? null, email: input.email ?? null, source: input.source || 'Manual', service_required: input.service_required ?? null });
    if (input.assignee_id) notify([input.assignee_id], { kind: 'lead', title: `Lead assigned to you: ${input.name}`, body: lead_code, link: `/leads?open=${id}` }, userId);
    return { id, lead_code };
  });
}

const digits = (s?: string | null) => (s || '').replace(/[^0-9]/g, '').slice(-10);

const MOBILE10 = (col: string) => `substr(replace(replace(replace(${col},' ',''),'-',''),'+',''), -10)`;
/** Client whose point of contact or director matches the sender's mobile / email. */
export function findClientBySender(m10: string, email?: string | null): { id: number } | undefined {
  if (m10) return get(`SELECT id FROM clients WHERE ${MOBILE10('poc_mobile')} = ? UNION ALL
    SELECT client_id FROM directors WHERE ${MOBILE10('mobile')} = ? LIMIT 1`, [m10, m10]);
  if (email) return get(`SELECT id FROM clients WHERE lower(poc_email) = ? UNION ALL SELECT client_id FROM directors WHERE lower(email) = ? LIMIT 1`,
    [email.toLowerCase(), email.toLowerCase()]);
  return undefined;
}

/** Inbound WhatsApp / email. Appends to an open lead from the same sender, otherwise creates a new lead. */
export function captureInbound(msg: { channel: 'WhatsApp' | 'Email'; name?: string | null; mobile?: string | null; email?: string | null;
  subject?: string | null; body?: string | null; ref?: string | null }) {
  if (msg.ref) {
    const dup = get<{ lead_id: number }>('SELECT lead_id FROM lead_messages WHERE ref = ?', [msg.ref]);
    if (dup) return { lead_id: dup.lead_id, created: false, duplicate: true };
  }
  const m10 = digits(msg.mobile);
  const open = m10
    ? get(`SELECT id FROM leads WHERE status IN ('New','Assigned') AND substr(replace(replace(replace(mobile,' ',''),'-',''),'+',''), -10) = ?
           AND created_at >= datetime('now','-30 days') ORDER BY id DESC LIMIT 1`, [m10])
    : msg.email ? get(`SELECT id FROM leads WHERE status IN ('New','Assigned') AND email = ? AND created_at >= datetime('now','-30 days') ORDER BY id DESC LIMIT 1`, [msg.email.toLowerCase()])
    : undefined;
  const existingClient = findClientBySender(m10, msg.email);
  if (existingClient) {
    // Keep a copy on the client's timeline so the conversation is visible from the client record.
    run(`INSERT OR IGNORE INTO client_notes (client_id, kind, subject, body, ref) VALUES (?,?,?,?,?)`,
      [existingClient.id, msg.channel === 'Email' ? 'Email in' : 'WhatsApp in', msg.subject || null,
        (msg.body || '').slice(0, 8000) || '(no text)', msg.ref ? `in:${msg.ref}` : null]);
  }
  let leadId: number; let created = false;
  if (open) leadId = open.id;
  else {
    const r = createLead({
      name: msg.name?.trim() || msg.email || msg.mobile || 'Unknown enquiry', mobile: msg.mobile, email: msg.email,
      service_required: (msg.subject || msg.body || '').slice(0, 140) || null, source: msg.channel, source_ref: msg.ref,
      referred_by: existingClient ? 'Existing client' : null, notes: msg.body?.slice(0, 4000) || null,
    }, null);
    leadId = r.id; created = true;
  }
  insert('lead_messages', { lead_id: leadId, channel: msg.channel, direction: 'in', sender: msg.mobile || msg.email || msg.ref,
    subject: msg.subject || null, body: msg.body || null, ref: msg.ref || null });
  return { lead_id: leadId, created };
}
