// KYC record (spec 7.4: KYC status is "linked from the KYC record"). The checklist depends on the entity type
// and its directors; the client's kyc_status is derived from it so the tracker and lists stay in step.
import { all, get, run } from '../db.ts';
import { KYC_DIRECTOR_DOCS, KYC_RECEIVED, kycEntityDocs } from '../constants.ts';

export interface KycItem {
  director_id: number; party: string; doc_type: string; status: string;
  received_date: string | null; note: string | null; updated_at: string | null; updated_by_name: string | null;
}

export function kycRecord(clientId: number) {
  const c = get<{ entity_type: string; gst_registered: number; name: string }>('SELECT entity_type, gst_registered, name FROM clients WHERE id = ?', [clientId]);
  if (!c) return null;
  const stored = new Map(all<any>(`SELECT k.*, u.name AS updated_by_name FROM kyc_documents k LEFT JOIN users u ON u.id = k.updated_by
    WHERE k.client_id = ?`, [clientId]).map((r) => [`${r.director_id}|${r.doc_type}`, r]));
  const item = (director_id: number, party: string, doc_type: string): KycItem => {
    const s = stored.get(`${director_id}|${doc_type}`);
    return { director_id, party, doc_type, status: s?.status || 'Pending', received_date: s?.received_date ?? null,
      note: s?.note ?? null, updated_at: s?.updated_at ?? null, updated_by_name: s?.updated_by_name ?? null };
  };
  const items: KycItem[] = kycEntityDocs(c.entity_type, !!c.gst_registered).map((d) => item(0, 'Entity', d));
  const personal = c.entity_type === 'Individual' || c.entity_type === 'Proprietorship';
  if (!personal) {
    for (const d of all<{ id: number; name: string }>('SELECT id, name FROM directors WHERE client_id = ? ORDER BY is_poc DESC, id', [clientId]))
      for (const doc of KYC_DIRECTOR_DOCS) items.push(item(d.id, d.name, doc));
  }
  return { items, status: kycStatusOf(items), started: stored.size > 0 };
}

export function kycStatusOf(items: { status: string }[]) {
  const req = items.filter((i) => i.status !== 'Not applicable');
  const got = req.filter((i) => KYC_RECEIVED.includes(i.status)).length;
  if (req.length && got === req.length) return 'Completed';
  return got ? 'Partial' : 'Pending';
}

/** Re-derive clients.kyc_status from the record. Clients with no KYC entries keep their imported/manual status. */
export function syncKycStatus(clientId: number) {
  const r = kycRecord(clientId);
  if (!r || !r.started) return null;
  run('UPDATE clients SET kyc_status = ? WHERE id = ?', [r.status, clientId]);
  return r.status;
}
