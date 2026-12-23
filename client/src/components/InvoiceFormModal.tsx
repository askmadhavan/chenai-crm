import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { ClientListRow } from '../lib/types';
import { inr, previewTotals, useBillingMeta, type InvoiceDetail, type UnbilledTask } from '../lib/billing';
import { Modal } from './ui';

interface DraftLine {
  key: string;
  task_id: number | null;
  reference_no?: string;
  description: string;
  sac: string;
  qty: number;
  rate: string;
  gst_rate: number;
}

let seq = 0;
const nextKey = () => `l${++seq}`;

export function InvoiceFormModal({
  open,
  onClose,
  defaultClientId,
  defaultTaskIds,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  defaultClientId?: number | null;
  defaultTaskIds?: number[];
  onCreated?: (d: InvoiceDetail) => void;
}) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const bm = useBillingMeta(open);
  const s = bm.data?.settings;
  const today = meta?.today || new Date().toISOString().slice(0, 10);

  const [clientId, setClientId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [pos, setPos] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setClientId(defaultClientId ? String(defaultClientId) : '');
    setInvoiceDate(today);
    setDueDate('');
    setPos('');
    setNotes('');
    setLines([]);
    setErr('');
  }, [open, defaultClientId, today]);

  const clientsQ = useQuery({
    queryKey: ['clients', 'picker'],
    queryFn: () => api<{ rows: ClientListRow[] }>('/clients'),
    enabled: open,
  });
  const client = clientsQ.data?.rows.find((c) => String(c.id) === clientId);

  const unbilledQ = useQuery({
    queryKey: ['billing', 'unbilled', clientId],
    queryFn: () => api<{ rows: UnbilledTask[] }>(`/billing/unbilled${qs({ client_id: clientId })}`),
    enabled: open && !!clientId,
  });

  const blankLine = (): DraftLine => ({ key: nextKey(), task_id: null, description: '', sac: s?.default_sac || '998222', qty: 1, rate: '', gst_rate: s?.gst_registered ? s.default_gst_rate : 0 });
  const taskLine = (t: UnbilledTask): DraftLine => ({
    key: nextKey(),
    task_id: t.id,
    reference_no: t.reference_no,
    description: `${t.nature_of_work}${t.period_month ? ` – ${t.period_month}` : t.period_fy ? ` – FY ${t.period_fy}` : ''}`,
    sac: s?.default_sac || '998222',
    qty: 1,
    rate: t.fee_amount ? String(t.fee_amount) : '',
    gst_rate: s?.gst_registered ? s.default_gst_rate : 0,
  });

  // Pre-select the requested tasks (e.g. "Bill this task" from a task row) once the unbilled list loads.
  useEffect(() => {
    if (!open || !unbilledQ.data || !s) return;
    setLines((cur) => {
      if (cur.length) return cur;
      const pre = defaultTaskIds?.length ? unbilledQ.data.rows.filter((t) => defaultTaskIds.includes(t.id)) : [];
      return pre.length ? pre.map(taskLine) : [blankLine()];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unbilledQ.data, s]);

  const clientState = client?.gst_registered && client.gstin ? client.gstin.slice(0, 2) : '';
  const placeOfSupply = pos || clientState || s?.state_code || '';
  const supply: 'intra' | 'inter' | 'none' = !s?.gst_registered ? 'none' : placeOfSupply === s.state_code ? 'intra' : 'inter';
  const totals = useMemo(
    () => previewTotals(lines.map((l) => ({ qty: l.qty, rate: Number(l.rate) || 0, gst_rate: l.gst_rate })), supply),
    [lines, supply],
  );
  const onInvoice = new Set(lines.map((l) => l.task_id).filter(Boolean));
  const available = (unbilledQ.data?.rows || []).filter((t) => !onInvoice.has(t.id)).sort((a, b) => Number(!!b.fee_amount) - Number(!!a.fee_amount));
  const [showAllTasks, setShowAllTasks] = useState(false);
  const shownTasks = showAllTasks ? available : available.slice(0, 8);

  const setLine = (key: string, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const mut = useMutation({
    mutationFn: () =>
      api<InvoiceDetail>('/billing/invoices', {
        method: 'POST',
        body: {
          client_id: Number(clientId),
          invoice_date: invoiceDate,
          due_date: dueDate || undefined,
          place_of_supply: placeOfSupply,
          notes: notes || undefined,
          lines: lines.map((l) => ({ task_id: l.task_id, description: l.description, sac: l.sac, qty: Number(l.qty), rate: Number(l.rate), gst_rate: l.gst_rate })),
        },
      }),
    onSuccess: (d) => {
      toast.success(`Invoice ${d.invoice.invoice_no} created`);
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['client', String(d.invoice.client_id)] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      onClose();
      onCreated?.(d);
    },
    onError: (e: Error) => setErr(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      large
      title="New invoice"
      footer={
        <>
          <div className="spacer" style={{ alignSelf: 'center' }}>
            <span className="muted small">Total </span>
            <b className="tnum" style={{ fontSize: 16 }}>{inr(totals.total)}</b>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={mut.isPending || !clientId || !lines.length}
            onClick={() => {
              setErr('');
              mut.mutate();
            }}
          >
            {mut.isPending ? 'Creating…' : 'Create invoice'}
          </button>
        </>
      }
    >
      <div className="stack">
        {s && !s.configured && (
          <div className="callout small">
            Firm details for invoices (address{s.gst_registered ? ', GSTIN' : ''}) are not filled in yet. An admin can add them under
            Settings → Invoicing.
          </div>
        )}
        {err && (
          <div className="error-box">
            <span className="small">{err}</span>
          </div>
        )}
        <div className="grid g4">
          <div className="field span2">
            <label className="req">Client</label>
            <select
              className="input"
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                setLines([]);
                setPos('');
              }}
            >
              <option value="">Select client…</option>
              {(clientsQ.data?.rows || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.lead_code}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="req">Invoice date</label>
            <input className="input" type="date" max={today} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Due date</label>
            <input className="input" type="date" min={invoiceDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <span className="hint">Blank = {s?.payment_terms_days ?? 15} days</span>
          </div>
        </div>

        {clientId && (
          <div className="grid g2">
            <div className="field">
              <label>Place of supply</label>
              <select className="input" value={placeOfSupply} onChange={(e) => setPos(e.target.value)}>
                {(bm.data?.states || []).map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} · {st.name}
                  </option>
                ))}
              </select>
              <span className="hint">
                {supply === 'none'
                  ? 'Firm is not GST registered: bill of supply, no tax.'
                  : supply === 'intra'
                    ? 'Same state as the firm: CGST + SGST.'
                    : 'Different state: IGST.'}
                {clientState ? ' Taken from the client GSTIN.' : ''}
              </span>
            </div>
            <div className="field">
              <label>Bill to</label>
              <div className="small" style={{ paddingTop: 6 }}>
                <b>{client?.name}</b>
                {client?.gstin ? <span className="mono muted"> · {client.gstin}</span> : <span className="muted"> · unregistered (B2C)</span>}
              </div>
            </div>
          </div>
        )}

        {clientId && available.length > 0 && (
          <div className="callout">
            <div className="small" style={{ marginBottom: 8 }}>
              <b>{available.length}</b> completed task{available.length === 1 ? '' : 's'} not billed yet
            </div>
            <div className="row wrap">
              {shownTasks.map((t) => (
                <button key={t.id} type="button" className="btn sm" onClick={() => setLines((ls) => [...ls.filter((l) => l.task_id || l.description || l.rate), taskLine(t)])}>
                  <Plus size={13} strokeWidth={1.75} />
                  <span className="mono small">{t.reference_no}</span> {t.nature_of_work}
                  {t.fee_amount ? <span className="muted"> · {inr(t.fee_amount)}</span> : null}
                </button>
              ))}
              {available.length > shownTasks.length && (
                <button type="button" className="btn ghost sm" onClick={() => setShowAllTasks(true)}>
                  +{available.length - shownTasks.length} more
                </button>
              )}
            </div>
          </div>
        )}

        {clientId && (
          <div className="table-wrap">
            <table className="t dense">
              <thead>
                <tr>
                  <th style={{ minWidth: 200 }}>Description</th>
                  <th style={{ width: 100 }}>SAC</th>
                  <th className="num" style={{ width: 68 }}>Qty</th>
                  <th className="num" style={{ width: 120 }}>Rate (₹)</th>
                  {supply !== 'none' && <th style={{ width: 92, minWidth: 92 }}>GST</th>}
                  <th className="num" style={{ width: 110 }}>Amount</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <td>
                      <input className="input" value={l.description} maxLength={300} placeholder="Service description" onChange={(e) => setLine(l.key, { description: e.target.value })} />
                      {l.reference_no && <div className="cell-sub mono">Task {l.reference_no}</div>}
                    </td>
                    <td>
                      <input className="input mono" value={l.sac} maxLength={8} inputMode="numeric" onChange={(e) => setLine(l.key, { sac: e.target.value.replace(/\D/g, '') })} />
                    </td>
                    <td>
                      <input className="input num" type="number" min={1} step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: Number(e.target.value) })} />
                    </td>
                    <td>
                      <input className="input num" type="number" min={0} step="0.01" value={l.rate} placeholder="0.00" onChange={(e) => setLine(l.key, { rate: e.target.value })} />
                    </td>
                    {supply !== 'none' && (
                      <td>
                        <select className="input" value={l.gst_rate} onChange={(e) => setLine(l.key, { gst_rate: Number(e.target.value) })}>
                          {(bm.data?.gstRates || [0, 5, 12, 18, 28]).map((r) => (
                            <option key={r} value={r}>
                              {r}%
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    <td className="num">{inr((Number(l.qty) || 0) * (Number(l.rate) || 0))}</td>
                    <td>
                      <button type="button" className="btn ghost sm icon" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                        <Trash2 size={14} strokeWidth={1.5} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="row" style={{ padding: '8px 0' }}>
              <button type="button" className="btn sm" onClick={() => setLines((ls) => [...ls, blankLine()])}>
                <Plus size={14} strokeWidth={1.75} /> Add line
              </button>
              <div className="spacer" />
              <table className="small" style={{ minWidth: 240 }}>
                <tbody>
                  <tr>
                    <td className="muted">Taxable value</td>
                    <td className="num">{inr(totals.subtotal)}</td>
                  </tr>
                  {supply === 'intra' && (
                    <>
                      <tr>
                        <td className="muted">CGST</td>
                        <td className="num">{inr(totals.cgst)}</td>
                      </tr>
                      <tr>
                        <td className="muted">SGST</td>
                        <td className="num">{inr(totals.sgst)}</td>
                      </tr>
                    </>
                  )}
                  {supply === 'inter' && (
                    <tr>
                      <td className="muted">IGST</td>
                      <td className="num">{inr(totals.igst)}</td>
                    </tr>
                  )}
                  <tr>
                    <td>
                      <b>Total</b>
                    </td>
                    <td className="num">
                      <b>{inr(totals.total)}</b>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {clientId && (
          <div className="field">
            <label>Notes on the invoice</label>
            <textarea className="input" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Engagement letter ref, period covered" />
          </div>
        )}
      </div>
    </Modal>
  );
}
