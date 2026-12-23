import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { ClientListRow } from '../lib/types';
import { inr, useBillingMeta, type InvoiceRow } from '../lib/billing';
import { Modal } from './ui';

/** Record money received: against one invoice, or on account for the client (applied to an invoice later). */
export function PaymentModal({
  open,
  onClose,
  clientId,
  invoice,
}: {
  open: boolean;
  onClose: () => void;
  clientId: number | null;
  invoice?: Pick<InvoiceRow, 'id' | 'invoice_no' | 'balance' | 'client_id'> | null;
}) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const bm = useBillingMeta(open);
  const today = meta?.today || new Date().toISOString().slice(0, 10);

  const [pickedClient, setPickedClient] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [mode, setMode] = useState('UPI');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const needsPicker = !invoice && !clientId;
  const clientsQ = useQuery({
    queryKey: ['clients', 'picker'],
    queryFn: () => api<{ rows: ClientListRow[] }>('/clients'),
    enabled: open && needsPicker,
  });
  const cid = invoice?.client_id ?? clientId ?? (pickedClient ? Number(pickedClient) : null);
  const openQ = useQuery({
    queryKey: ['billing', 'invoices', 'open', cid],
    queryFn: () => api<{ rows: InvoiceRow[] }>(`/billing/invoices${qs({ client_id: cid, status: 'open' })}`),
    enabled: open && !!cid && !invoice,
  });

  useEffect(() => {
    if (!open) return;
    setPickedClient('');
    setInvoiceId(invoice ? String(invoice.id) : '');
    setAmount(invoice ? String(invoice.balance) : '');
    setPaidOn(today);
    setMode('UPI');
    setReference('');
    setNote('');
    setErr('');
  }, [open, invoice, today]);

  const selected = invoice ?? openQ.data?.rows.find((r) => String(r.id) === invoiceId);

  const mut = useMutation({
    mutationFn: () =>
      api('/billing/payments', {
        method: 'POST',
        body: { client_id: cid, invoice_id: invoiceId ? Number(invoiceId) : null, amount: Number(amount), paid_on: paidOn, mode, reference: reference || null, note: note || null },
      }),
    onSuccess: () => {
      toast.success('Payment recorded');
      qc.invalidateQueries({ queryKey: ['billing'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['client', String(cid)] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      onClose();
    },
    onError: (e: Error) => setErr(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={invoice ? `Record payment · ${invoice.invoice_no}` : 'Record payment'}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={mut.isPending || !cid || !(Number(amount) > 0)}
            onClick={() => {
              setErr('');
              mut.mutate();
            }}
          >
            {mut.isPending ? 'Saving…' : 'Save receipt'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        {err && (
          <div className="error-box">
            <span className="small">{err}</span>
          </div>
        )}
        {needsPicker && (
          <div className="field">
            <label className="req">Client</label>
            <select
              className="input"
              value={pickedClient}
              onChange={(e) => {
                setPickedClient(e.target.value);
                setInvoiceId('');
                setAmount('');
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
        )}
        {!invoice && !!cid && (
          <div className="field">
            <label>Against invoice</label>
            <select
              className="input"
              value={invoiceId}
              onChange={(e) => {
                setInvoiceId(e.target.value);
                const inv = openQ.data?.rows.find((r) => String(r.id) === e.target.value);
                if (inv) setAmount(String(inv.balance));
              }}
            >
              <option value="">On account (apply to an invoice later)</option>
              {(openQ.data?.rows || []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.invoice_no} · balance {inr(r.balance)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid g2">
          <div className="field">
            <label className="req">Amount received (₹)</label>
            <input className="input num" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
            {selected && <span className="hint">Balance due {inr(selected.balance)}</span>}
          </div>
          <div className="field">
            <label className="req">Received on</label>
            <input className="input" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </div>
        </div>
        <div className="grid g2">
          <div className="field">
            <label className="req">Mode</label>
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
              {(bm.data?.modes || ['UPI']).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className={mode === 'Cash' ? '' : 'req'}>{mode === 'Cheque' ? 'Cheque number' : 'Transaction ID / UTR'}</label>
            <input className="input mono" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Note</label>
          <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
