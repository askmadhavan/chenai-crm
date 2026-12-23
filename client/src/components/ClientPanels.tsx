// Client profile tabs: billing ledger, documents and the unified timeline with notes.
import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock, Download, Globe, Eye, FileText, IndianRupee, Mail, MessageSquare, NotebookPen, Phone, Pin, Plus, Printer, Receipt, Trash2, Upload, Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime } from '../lib/format';
import { inr, openInvoicePrint, type LedgerResponse } from '../lib/billing';
import { EmptyState, ErrorBox, LoadingTable, Modal, StatusPill } from './ui';
import { InvoiceFormModal } from './InvoiceFormModal';
import { InvoiceDrawer } from './InvoiceDrawer';
import { PaymentModal } from './PaymentModal';
import { RetainerPlans } from './Extras';

// ---------------------------------------------------------------- billing
export function ClientBillingPanel({ clientId }: { clientId: number }) {
  const qc = useQueryClient();
  const [newOpen, setNewOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState<number | null>(null);
  const [applyFor, setApplyFor] = useState<number | null>(null);
  const q = useQuery({ queryKey: ['billing', 'ledger', clientId], queryFn: () => api<LedgerResponse>(`/billing/clients/${clientId}/ledger`) });
  const d = q.data;
  const openInvoices = (d?.invoices || []).filter((i) => i.status === 'Issued' || i.status === 'Partially paid');
  const applyMut = useMutation({
    mutationFn: ({ paymentId, invoiceId }: { paymentId: number; invoiceId: number }) =>
      api(`/billing/payments/${paymentId}/apply`, { method: 'POST', body: { invoice_id: invoiceId } }),
    onSuccess: () => {
      toast.success('Payment applied');
      setApplyFor(null);
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['client', String(clientId)] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.error) return <div className="panel-body"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>;
  if (q.isLoading || !d) return <LoadingTable cols={5} rows={6} />;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <div className="filters">
        <span className="small muted">
          Billed <b className="tnum">{inr(d.summary.invoiced)}</b> · received <b className="tnum">{inr(d.summary.received)}</b> · balance{' '}
          <b className="tnum" style={d.summary.balance > 0 ? { color: 'var(--bad)' } : undefined}>{inr(d.summary.balance)}</b>
          {d.summary.overdue > 0 && <> · overdue <b className="tnum" style={{ color: 'var(--bad)' }}>{inr(d.summary.overdue)}</b></>}
          {d.summary.unapplied > 0 && <> · on account {inr(d.summary.unapplied)}</>}
        </span>
        <div className="spacer" />
        <button type="button" className="btn sm" onClick={() => setPayOpen(true)}>
          <IndianRupee size={14} strokeWidth={1.75} /> Record payment
        </button>
        <button type="button" className="btn sm primary" onClick={() => setNewOpen(true)}>
          <Plus size={14} strokeWidth={1.75} /> New invoice
        </button>
      </div>

      {!d.invoices.length && !d.payments.length ? (
        <EmptyState title="No invoices or payments yet" desc="Bill completed tasks for this client with New invoice." />
      ) : (
        <div>
          <div className="table-wrap">
            <table className="t dense">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Due</th>
                  <th className="num">Total</th>
                  <th className="num">Balance</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...d.invoices].reverse().map((i) => {
                  const bal = i.status === 'Cancelled' ? 0 : i.total - i.amount_paid;
                  const overdue = bal > 0 && i.due_date && i.due_date < today;
                  return (
                    <tr key={i.id} onClick={() => setActiveInvoice(i.id)} style={{ cursor: 'pointer' }}>
                      <td className="mono">{i.invoice_no}</td>
                      <td className="nowrap">{fmtDate(i.invoice_date)}</td>
                      <td className="nowrap">{fmtDate(i.due_date)}</td>
                      <td className="num">{inr(i.total)}</td>
                      <td className="num">{i.status === 'Cancelled' ? '—' : inr(bal)}</td>
                      <td><StatusPill value={overdue ? 'Overdue' : i.status} tone={overdue ? 'bad' : undefined} /></td>
                      <td className="num">
                        <button type="button" className="btn ghost sm icon" aria-label="Print" onClick={(e) => { e.stopPropagation(); openInvoicePrint(i.id); }}>
                          <Printer size={14} strokeWidth={1.5} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="panel-body" style={{ paddingTop: 20 }}>
            <h3 className="label" style={{ marginBottom: 8 }}>Statement of account</h3>
            <div className="table-wrap">
              <table className="t dense">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Detail</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={`${r.kind}-${r.id}`}>
                      <td className="nowrap">{fmtDate(r.date)}</td>
                      <td className="mono nowrap">{r.ref}</td>
                      <td>
                        <div className="cell-clip">{r.detail}</div>
                        {r.kind === 'payment' && r.detail.endsWith('on account') && openInvoices.length > 0 && (
                          applyFor === r.id ? (
                            <select
                              className="input"
                              style={{ height: 28, marginTop: 4, maxWidth: 260 }}
                              defaultValue=""
                              onChange={(e) => e.target.value && applyMut.mutate({ paymentId: r.id, invoiceId: Number(e.target.value) })}
                            >
                              <option value="">Apply to invoice…</option>
                              {openInvoices.map((i) => (
                                <option key={i.id} value={i.id}>{i.invoice_no} · balance {inr(i.total - i.amount_paid)}</option>
                              ))}
                            </select>
                          ) : (
                            <button type="button" className="btn ghost sm" onClick={() => setApplyFor(r.id)}>Apply to invoice</button>
                          )
                        )}
                      </td>
                      <td className="num">{r.debit ? inr(r.debit) : ''}</td>
                      <td className="num">{r.credit ? inr(r.credit) : ''}</td>
                      <td className="num"><b>{inr(r.balance)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <div style={{ borderTop: '1px solid var(--border)', marginTop: 8 }}>
        <div className="panel-body" style={{ paddingBottom: 0 }}><h3 className="label">Retainers</h3></div>
        <RetainerPlans clientId={clientId} />
      </div>
      <InvoiceFormModal open={newOpen} onClose={() => setNewOpen(false)} defaultClientId={clientId} onCreated={(x) => setActiveInvoice(x.invoice.id)} />
      <PaymentModal open={payOpen} onClose={() => setPayOpen(false)} clientId={clientId} />
      <InvoiceDrawer invoiceId={activeInvoice} onClose={() => setActiveInvoice(null)} />
    </div>
  );
}

// ---------------------------------------------------------------- documents
interface DocRow {
  id: number;
  category: string;
  director_id: number;
  director_name: string | null;
  kyc_doc_type: string | null;
  task_id: number | null;
  reference_no: string | null;
  filename: string;
  mime: string | null;
  size: number;
  note: string | null;
  uploaded_at: string;
  uploaded_by_name: string | null;
}
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const PREVIEWABLE = /\.(pdf|png|jpe?g|webp|gif)$/i;

export function ClientDocumentsPanel({
  clientId,
  kycItems,
  tasks,
}: {
  clientId: number;
  kycItems: { director_id: number; party: string; doc_type: string; status: string }[];
  tasks: { id: number; reference_no: string; nature_of_work: string }[];
}) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [cat, setCat] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState<DocRow | null>(null);
  const q = useQuery({
    queryKey: ['client', String(clientId), 'documents'],
    queryFn: () => api<{ rows: DocRow[]; categories: string[]; max_bytes: number }>(`/clients/${clientId}/documents`),
  });
  const del = useMutation({
    mutationFn: (id: number) => api(`/clients/${clientId}/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Document deleted');
      setConfirmDel(null);
      qc.invalidateQueries({ queryKey: ['client', String(clientId)] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = (q.data?.rows || []).filter((r) => !cat || r.category === cat);
  const counts = new Map<string, number>();
  for (const r of q.data?.rows || []) counts.set(r.category, (counts.get(r.category) || 0) + 1);

  return (
    <div>
      <div className="filters">
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories ({q.data?.rows.length ?? 0})</option>
          {(q.data?.categories || []).map((c) => (
            <option key={c} value={c}>{c} ({counts.get(c) || 0})</option>
          ))}
        </select>
        <div className="spacer" />
        {can('edit') && (
          <button type="button" className="btn sm primary" onClick={() => setUploadOpen(true)}>
            <Upload size={14} strokeWidth={1.75} /> Upload
          </button>
        )}
      </div>
      {q.error && <div className="panel-body"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>}
      {q.isLoading ? (
        <LoadingTable cols={5} rows={5} />
      ) : !rows.length ? (
        <EmptyState title="No documents" desc="Upload KYC proofs, returns, acknowledgements and signed financials here. Uploading a KYC proof ticks that item as received." />
      ) : (
        <div className="table-wrap">
          <table className="t dense">
            <thead>
              <tr>
                <th>File</th>
                <th>Category</th>
                <th>Linked to</th>
                <th>Uploaded</th>
                <th className="num">Size</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <FileText size={15} strokeWidth={1.5} className="muted" aria-hidden="true" />
                      <span className="cell-title" title={r.filename}>{r.filename}</span>
                    </div>
                    {r.note && <div className="cell-sub">{r.note}</div>}
                  </td>
                  <td><StatusPill value={r.category} tone="neutral" /></td>
                  <td className="small">
                    {r.kyc_doc_type ? `KYC · ${r.director_id ? `${r.director_name} · ` : ''}${r.kyc_doc_type}` : r.reference_no ? <span className="mono">{r.reference_no}</span> : <span className="faint">—</span>}
                  </td>
                  <td>
                    <div className="nowrap">{fmtDate(r.uploaded_at)}</div>
                    <div className="cell-sub">{r.uploaded_by_name}</div>
                  </td>
                  <td className="num small">{fmtSize(r.size)}</td>
                  <td className="num nowrap">
                    {PREVIEWABLE.test(r.filename) && (
                      <a className="btn ghost sm icon" aria-label="View" href={`/api/clients/${clientId}/documents/${r.id}/download?inline=1`} target="_blank" rel="noopener">
                        <Eye size={14} strokeWidth={1.5} />
                      </a>
                    )}
                    <a className="btn ghost sm icon" aria-label="Download" href={`/api/clients/${clientId}/documents/${r.id}/download`}>
                      <Download size={14} strokeWidth={1.5} />
                    </a>
                    {can('delete') && (
                      <button type="button" className="btn ghost sm icon" aria-label="Delete" onClick={() => setConfirmDel(r)}>
                        <Trash2 size={14} strokeWidth={1.5} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        clientId={clientId}
        categories={q.data?.categories || []}
        maxBytes={q.data?.max_bytes || 20 * 1024 * 1024}
        kycItems={kycItems}
        tasks={tasks}
      />
      <Modal
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        title="Delete document?"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirmDel(null)}>Keep</button>
            <button type="button" className="btn danger" disabled={del.isPending} onClick={() => confirmDel && del.mutate(confirmDel.id)}>Delete</button>
          </>
        }
      >
        <p className="small">
          <b>{confirmDel?.filename}</b> will be removed from the server. The audit log keeps a record of the upload and the deletion.
        </p>
      </Modal>
    </div>
  );
}

function UploadModal({
  open, onClose, clientId, categories, maxBytes, kycItems, tasks,
}: {
  open: boolean; onClose: () => void; clientId: number; categories: string[]; maxBytes: number;
  kycItems: { director_id: number; party: string; doc_type: string; status: string }[];
  tasks: { id: number; reference_no: string; nature_of_work: string }[];
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [category, setCategory] = useState('Other');
  const [kyc, setKyc] = useState('');
  const [taskId, setTaskId] = useState('');
  const [note, setNote] = useState('');
  const [drag, setDrag] = useState(false);
  React.useEffect(() => {
    if (open) { setFiles([]); setCategory('Other'); setKyc(''); setTaskId(''); setNote(''); }
  }, [open]);
  const tooBig = files.filter((f) => f.size > maxBytes);
  const mut = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      files.forEach((f) => fd.append('files', f, f.name));
      fd.append('category', category);
      if (kyc) {
        const [dir, ...doc] = kyc.split('|');
        fd.append('director_id', dir);
        fd.append('kyc_doc_type', doc.join('|'));
      }
      if (taskId) fd.append('task_id', taskId);
      if (note) fd.append('note', note);
      return api(`/clients/${clientId}/documents`, { method: 'POST', formData: fd });
    },
    onSuccess: () => {
      toast.success(`${files.length} file${files.length === 1 ? '' : 's'} uploaded`);
      qc.invalidateQueries({ queryKey: ['client', String(clientId)] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Upload documents"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={!files.length || tooBig.length > 0 || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? 'Uploading…' : `Upload${files.length ? ` ${files.length}` : ''}`}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <button
          type="button"
          className="callout"
          style={{ textAlign: 'center', padding: 24, borderStyle: 'dashed', background: drag ? 'var(--ground)' : undefined, cursor: 'pointer', width: '100%' }}
          onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); setFiles(Array.from(e.dataTransfer.files).slice(0, 10)); }}
        >
          <Upload size={20} strokeWidth={1.5} aria-hidden="true" />
          <div style={{ marginTop: 6 }}>{files.length ? files.map((f) => f.name).join(', ') : 'Drop files here or choose files'}</div>
          <div className="small muted">PDF, images, Office files, ITR/GST JSON, ZIP · up to {maxBytes / 1048576} MB each · max 10</div>
        </button>
        <input ref={input} type="file" multiple hidden onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 10))} />
        {tooBig.length > 0 && <div className="error-box"><span className="small">Too large: {tooBig.map((f) => f.name).join(', ')}</span></div>}
        <div className="grid g2">
          <div className="field">
            <label>Category</label>
            <select className="input" value={kyc ? 'KYC' : category} disabled={!!kyc} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label>KYC item (optional)</label>
            <select className="input" value={kyc} onChange={(e) => setKyc(e.target.value)}>
              <option value="">Not a KYC proof</option>
              {kycItems.filter((i) => i.status !== 'Not applicable').map((i) => (
                <option key={`${i.director_id}|${i.doc_type}`} value={`${i.director_id}|${i.doc_type}`}>
                  {i.party} · {i.doc_type}{i.status === 'Pending' ? '' : ` (${i.status.toLowerCase()})`}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Task (optional)</label>
            <select className="input" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
              <option value="">—</option>
              {tasks.slice(0, 200).map((t) => <option key={t.id} value={t.id}>{t.reference_no} · {t.nature_of_work}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Note</label>
            <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. FY 2025-26 acknowledgement" />
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- timeline & notes
interface TimelineItem {
  type: 'note' | 'message' | 'task' | 'followup' | 'document' | 'invoice' | 'payment';
  id: number;
  at: string;
  title: string;
  subject?: string | null;
  body?: string | null;
  pinned?: number;
  user_id?: number | null;
  user_name?: string | null;
  status?: string;
  recipient?: string;
  old_value?: string | null;
  new_value?: string | null;
  reference_no?: string;
  nature_of_work?: string;
  amount?: number;
}

const ICONS: Record<string, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  Note: NotebookPen, Call: Phone, Meeting: Users, 'Email in': Mail, 'WhatsApp in': MessageSquare, Portal: Globe,
  message: Mail, task: CalendarClock, followup: MessageSquare, document: FileText, invoice: Receipt, payment: IndianRupee,
};
const FILTERS: { key: string; label: string; match: (i: TimelineItem) => boolean }[] = [
  { key: '', label: 'Everything', match: () => true },
  { key: 'notes', label: 'Notes & calls', match: (i) => i.type === 'note' && !i.title.endsWith(' in') },
  { key: 'messages', label: 'Emails, WhatsApp & portal', match: (i) => i.type === 'message' || (i.type === 'note' && (i.title.endsWith(' in') || i.title === 'Portal')) },
  { key: 'tasks', label: 'Task changes', match: (i) => i.type === 'task' || i.type === 'followup' },
  { key: 'money', label: 'Invoices & payments', match: (i) => i.type === 'invoice' || i.type === 'payment' },
  { key: 'docs', label: 'Documents', match: (i) => i.type === 'document' },
];

export function ClientTimelinePanel({ clientId }: { clientId: number }) {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<'Note' | 'Call' | 'Meeting'>('Note');
  const [body, setBody] = useState('');
  const [when, setWhen] = useState('');
  const q = useQuery({ queryKey: ['client', String(clientId), 'timeline'], queryFn: () => api<{ rows: TimelineItem[] }>(`/clients/${clientId}/timeline`) });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['client', String(clientId), 'timeline'] });
  const add = useMutation({
    mutationFn: () => api(`/clients/${clientId}/notes`, { method: 'POST', body: { kind, body, happened_at: when ? new Date(when).toISOString() : undefined } }),
    onSuccess: () => { setBody(''); setWhen(''); invalidate(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const pin = useMutation({
    mutationFn: (n: TimelineItem) => api(`/clients/${clientId}/notes/${n.id}`, { method: 'PATCH', body: { pinned: !n.pinned } }),
    onSuccess: invalidate,
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: (id: number) => api(`/clients/${clientId}/notes/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
    onError: (e: Error) => toast.error(e.message),
  });
  const f = FILTERS.find((x) => x.key === filter)!;
  const rows = (q.data?.rows || []).filter(f.match);

  return (
    <div>
      <div className="panel-body" style={{ borderBottom: '1px solid var(--border)' }}>
        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) add.mutate();
          }}
        >
          <div className="row wrap">
            <div className="seg" role="group" aria-label="Type">
              {(['Note', 'Call', 'Meeting'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'Note' ? 'Note' : `Log ${k.toLowerCase()}`}</button>
              ))}
            </div>
            {kind !== 'Note' && (
              <input className="input" type="datetime-local" style={{ width: 'auto' }} value={when} onChange={(e) => setWhen(e.target.value)} aria-label="When" />
            )}
          </div>
          <textarea
            className="input"
            rows={2}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={kind === 'Call' ? 'What was discussed on the call?' : kind === 'Meeting' ? 'Meeting notes and agreed next steps' : 'Add a note for the team'}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && body.trim()) add.mutate(); }}
          />
          <div className="row">
            <span className="small faint">Ctrl/⌘ + Enter to save</span>
            <div className="spacer" />
            <button type="submit" className="btn sm primary" disabled={!body.trim() || add.isPending}>Save {kind.toLowerCase()}</button>
          </div>
        </form>
      </div>
      <div className="filters">
        <select className="input" value={filter} onChange={(e) => setFilter(e.target.value)}>
          {FILTERS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
      </div>
      {q.isLoading ? (
        <LoadingTable cols={2} rows={6} />
      ) : !rows.length ? (
        <EmptyState title="Nothing here yet" desc="Notes, calls, emails, WhatsApp messages, task changes, invoices and documents for this client show up in one place." />
      ) : (
        <ul className="timeline" style={{ padding: '0 16px' }}>
          {rows.map((i) => {
            const Icon = ICONS[i.type === 'note' ? i.title : i.type] || NotebookPen;
            const mine = i.type === 'note' && i.user_id === user?.id;
            return (
              <li key={`${i.type}-${i.id}`}>
                <time>{fmtDateTime(i.at)}</time>
                <div>
                  <div className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                    <span className="muted" style={{ paddingTop: 2 }}><Icon size={14} strokeWidth={1.5} /></span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div>
                        <b>{i.type === 'task' ? taskTitle(i) : i.title}</b>
                        {i.pinned ? <span className="small muted"> · pinned</span> : null}
                        {i.subject && <span className={i.type === 'invoice' || i.type === 'payment' ? 'mono' : ''}> · {i.subject}</span>}
                        {i.amount != null && <span className="tnum"> · {inr(i.amount)}</span>}
                        {i.type === 'message' && i.status && <> · <StatusPill value={i.status} /></>}
                      </div>
                      {i.body && i.type !== 'invoice' && (
                        <div className="small" style={{ whiteSpace: 'pre-line', marginTop: 2, maxHeight: 120, overflow: 'hidden' }}>{i.body}</div>
                      )}
                      <div className="small muted">
                        {i.user_name || (i.type === 'note' ? 'Received' : 'Automatic')}
                        {i.recipient ? ` → ${i.recipient}` : ''}
                      </div>
                    </div>
                    {i.type === 'note' && i.user_id && (
                      <div className="row" style={{ gap: 2 }}>
                        <button type="button" className="btn ghost sm icon" aria-label={i.pinned ? 'Unpin' : 'Pin'} onClick={() => pin.mutate(i)}>
                          <Pin size={13} strokeWidth={1.5} />
                        </button>
                        {(mine || can('delete')) && (
                          <button type="button" className="btn ghost sm icon" aria-label="Delete note" onClick={() => del.mutate(i.id)}>
                            <Trash2 size={13} strokeWidth={1.5} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function taskTitle(i: TimelineItem) {
  const what = `${i.reference_no} ${i.nature_of_work}`;
  if (i.title === 'created') return `Task created · ${what}`;
  if (i.title === 'status') return `${what}: ${i.old_value ? `${i.old_value} → ` : ''}${i.new_value}`;
  if (i.title === 'payment_status') return `${what}: ${i.new_value}`;
  if (i.title === 'assignee') return `${what}: reassigned ${i.old_value ? `from ${i.old_value} ` : ''}to ${i.new_value}`;
  return `${what}: ${i.title.replace(/_/g, ' ')} ${i.new_value ?? ''}`;
}
