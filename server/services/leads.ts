// Lead creation (manual, WhatsApp, email) — every path goes through createLead so every lead gets a code.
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
    return { id, lead_code };
  });
}

const digits = (s?: string | null) => (s || '').replace(/[^0-9]/g, '').slice(-10);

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
  let leadId: number; let created = false;
  if (open) leadId = open.id;
  else {
    const existingClient = m10
      ? get(`SELECT id FROM clients WHERE substr(replace(replace(replace(poc_mobile,' ',''),'-',''),'+',''), -10) = ?`, [m10])
      : msg.email ? get('SELECT id FROM clients WHERE lower(poc_email) = ?', [msg.email.toLowerCase()]) : undefined;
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
