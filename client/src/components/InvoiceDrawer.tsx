import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Download, IndianRupee, Link2, Mail, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime } from '../lib/format';
import { inr, openInvoicePrint, useBillingMeta, type InvoiceDetail, type PaymentRow } from '../lib/billing';
import { Drawer, ErrorBox, LoadingTable, Modal, StatusPill } from './ui';
import { PaymentModal } from './PaymentModal';

export function InvoiceDrawer({ invoiceId, onClose }: { invoiceId: number | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [payOpen, setPayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<PaymentRow | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);

  const q = useQuery({
    queryKey: ['billing', 'invoice', invoiceId],
    queryFn: () => api<InvoiceDetail>(`/billing/invoices/${invoiceId}`),
    enabled: !!invoiceId,
  });
  const d = q.data;
  const inv = d?.invoice;
  const bm = useBillingMeta(!!invoiceId);
  const link = useMutation({
    mutationFn: () => api<{ url: string }>(`/billing/invoices/${invoiceId}/payment-link`, { method: 'POST', body: {} }),
    onSuccess: (r) => { navigator.clipboard?.writeText(r.url); toast.success(`Payment link copied: ${r.url}`); qc.invalidateQueries({ queryKey: ['billing', 'invoice', invoiceId] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['billing'] });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    if (inv) qc.invalidateQueries({ queryKey: ['client', String(inv.client_id)] });
  };

  return (
    <Drawer
      open={!!invoiceId}
      onClose={onClose}
      title={inv ? <span className="mono">{inv.invoice_no}</span> : 'Invoice'}
      subtitle={inv ? <>{inv.client_name} · {fmtDate(inv.invoice_date)}</> : undefined}
      footer={
        inv && (
          <>
            {inv.status !== 'Cancelled' && (
              <button type="button" className="btn danger" onClick={() => setCancelOpen(true)}>
                <Ban size={14} strokeWidth={1.5} /> Cancel invoice
              </button>
            )}
            <div className="spacer" />
            <button type="button" className="btn" onClick={() => openInvoicePrint(inv.id)}>
              <Printer size={14} strokeWidth={1.5} /> Print
            </button>
            <a className="btn" href={`/api/billing/invoices/${inv.id}/pdf`}>
              <Download size={14} strokeWidth={1.5} /> PDF
            </a>
            {inv.status !== 'Cancelled' && (
              <button type="button" className="btn" onClick={() => setEmailOpen(true)}>
                <Mail size={14} strokeWidth={1.5} /> Email
              </button>
            )}
            {inv.balance > 0 && bm.data?.online_payments && (
              <button type="button" className="btn" disabled={link.isPending} onClick={() => link.mutate()}>
                <Link2 size={14} strokeWidth={1.5} /> Payment link
              </button>
            )}
            {inv.balance > 0 && (
              <button type="button" className="btn primary" onClick={() => setPayOpen(true)}>
                <IndianRupee size={14} strokeWidth={1.75} /> Record payment
              </button>
            )}
          </>
        )
      }
    >
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading || !d || !inv ? (
        <LoadingTable cols={3} rows={6} />
      ) : (
        <div className="stack">
          <div className="kpis">
            <div className="kpi">
              <div className="v">{inr(inv.total)}</div>
              <div className="k">Invoice total</div>
            </div>
            <div className="kpi">
              <div className="v">{inr(inv.amount_paid)}</div>
              <div className="k">Received</div>
            </div>
            <div className={`kpi${inv.balance > 0 && inv.due_date && inv.due_date < new Date().toISOString().slice(0, 10) ? ' alert' : ''}`}>
              <div className="v">{inr(inv.balance)}</div>
              <div className="k">Balance · due {fmtDate(inv.due_date)}</div>
            </div>
          </div>

          <dl className="dl">
            <div>
              <dt>Status</dt>
              <dd>
                <StatusPill value={inv.status} />
                {inv.cancel_reason && <div className="small muted">{inv.cancel_reason}</div>}
              </dd>
            </div>
            <div>
              <dt>Client</dt>
              <dd>
                <Link to={`/clients/${inv.client_id}`} onClick={onClose}>
                  {inv.client_name}
                </Link>
                <div className="small mono muted">{inv.lead_code}</div>
              </dd>
            </div>
            <div>
              <dt>Bill to GSTIN</dt>
              <dd className="mono">{inv.bill_to_gstin || 'Unregistered'}</dd>
            </div>
            <div>
              <dt>Tax</dt>
              <dd>
                {inv.supply_type === 'intra'
                  ? `CGST ${inr(inv.cgst)} + SGST ${inr(inv.sgst)}`
                  : inv.supply_type === 'inter'
                    ? `IGST ${inr(inv.igst)}`
                    : 'No GST (bill of supply)'}
              </dd>
            </div>
            <div>
              <dt>Emailed</dt>
              <dd>{inv.emailed_at ? fmtDateTime(inv.emailed_at) : 'Not yet'}</dd>
            </div>
            <div>
              <dt>Created by</dt>
              <dd>
                {inv.created_by_name || '—'} · {fmtDateTime(inv.created_at)}
              </dd>
            </div>
          </dl>

          <div>
            <h3 className="label" style={{ marginBottom: 6 }}>
              Lines
            </h3>
            <div className="table-wrap">
              <table className="t dense">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>SAC</th>
                    <th className="num">Taxable</th>
                    <th className="num">GST</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <div className="cell-title">{l.description}</div>
                        {l.reference_no && <div className="cell-sub mono">{l.reference_no}</div>}
                      </td>
                      <td className="mono">{l.sac || '—'}</td>
                      <td className="num">{inr(l.amount)}</td>
                      <td className="num">{inv.supply_type === 'none' ? '—' : `${l.gst_rate}%`}</td>
                      <td className="num">{inr(l.amount + l.tax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h3 className="label" style={{ marginBottom: 6 }}>
              Payments
            </h3>
            {!d.payments.length ? (
              <div className="small muted">No payments recorded.</div>
            ) : (
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th>Mode</th>
                      <th className="num">Amount</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {d.payments.map((p) => (
                      <tr key={p.id} style={p.voided ? { opacity: 0.55 } : undefined}>
                        <td>
                          <div className="mono">{p.receipt_no}</div>
                          {p.voided ? <div className="cell-sub">Void · {p.void_reason}</div> : p.reference && <div className="cell-sub mono">{p.reference}</div>}
                        </td>
                        <td className="nowrap">{fmtDate(p.paid_on)}</td>
                        <td className="nowrap">{p.mode}</td>
                        <td className="num">{p.voided ? <s>{inr(p.amount)}</s> : inr(p.amount)}</td>
                        <td className="num">
                          {!p.voided && (
                            <button type="button" className="btn ghost sm" onClick={() => setVoidTarget(p)}>
                              Void
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {inv.notes && (
            <div>
              <h3 className="label">Notes</h3>
              <p className="small" style={{ whiteSpace: 'pre-line' }}>
                {inv.notes}
              </p>
            </div>
          )}
        </div>
      )}

      {inv && (
        <>
          <PaymentModal open={payOpen} onClose={() => setPayOpen(false)} clientId={inv.client_id} invoice={inv} />
          <ReasonModal
            open={cancelOpen}
            title={`Cancel ${inv.invoice_no}?`}
            desc="The invoice number stays used (GST serials cannot be reused). Linked tasks go back to “Invoice not shared” so they can be billed again."
            action="Cancel invoice"
            onClose={() => setCancelOpen(false)}
            onConfirm={(reason) => api(`/billing/invoices/${inv.id}/cancel`, { method: 'POST', body: { reason } })}
            onDone={() => {
              toast.success('Invoice cancelled');
              refresh();
            }}
          />
          <ReasonModal
            open={!!voidTarget}
            title={`Void receipt ${voidTarget?.receipt_no ?? ''}?`}
            desc="Use this for a bounced cheque or an entry made by mistake. The receipt stays on record, marked void."
            action="Void payment"
            onClose={() => setVoidTarget(null)}
            onConfirm={(reason) => api(`/billing/payments/${voidTarget!.id}/void`, { method: 'POST', body: { reason } })}
            onDone={() => {
              toast.success('Payment voided');
              refresh();
            }}
          />
          <EmailInvoiceModal open={emailOpen} onClose={() => setEmailOpen(false)} invoiceId={inv.id} defaultTo={inv.poc_email || ''} onSent={refresh} />
        </>
      )}
    </Drawer>
  );
}

export function ReasonModal({
  open,
  title,
  desc,
  action,
  onClose,
  onConfirm,
  onDone,
}: {
  open: boolean;
  title: string;
  desc: string;
  action: string;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<unknown>;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const mut = useMutation({
    mutationFn: () => onConfirm(reason),
    onSuccess: () => {
      setReason('');
      onClose();
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Keep
          </button>
          <button type="button" className="btn danger" disabled={!reason.trim() || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? 'Saving…' : action}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <p className="small muted">{desc}</p>
        <div className="field">
          <label className="req">Reason</label>
          <input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </div>
      </div>
    </Modal>
  );
}

function EmailInvoiceModal({ open, onClose, invoiceId, defaultTo, onSent }: { open: boolean; onClose: () => void; invoiceId: number; defaultTo: string; onSent: () => void }) {
  const [to, setTo] = useState(defaultTo);
  React.useEffect(() => {
    if (open) setTo(defaultTo);
  }, [open, defaultTo]);
  const mut = useMutation({
    mutationFn: () => api<{ status: string; error?: string }>(`/billing/invoices/${invoiceId}/email`, { method: 'POST', body: { to } }),
    onSuccess: (r) => {
      if (r.status === 'failed') toast.error(`Email failed: ${r.error}`);
      else toast.success(r.status === 'simulated' ? 'Logged (simulate mode: no email left the system)' : 'Invoice emailed');
      onClose();
      onSent();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Email invoice"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!to.trim() || mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? 'Sending…' : 'Send'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="field">
          <label className="req">To</label>
          <input className="input" type="email" value={to} onChange={(e) => setTo(e.target.value)} autoFocus />
        </div>
        <p className="small muted">The invoice is sent as the email body with the PDF attached, plus bank and UPI details. It is logged under Reminders and on the client timeline.</p>
      </div>
    </Modal>
  );
}
