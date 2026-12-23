import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, IndianRupee, Plus, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import { inr, openInvoicePrint, type InvoiceRow, type PaymentRow, type UnbilledTask } from '../lib/billing';
import { EmptyState, ErrorBox, LoadingTable, PageHead, Pagination, StatusPill } from '../components/ui';
import { InvoiceFormModal } from '../components/InvoiceFormModal';
import { InvoiceDrawer } from '../components/InvoiceDrawer';
import { PaymentModal } from '../components/PaymentModal';
import { RetainerPlans } from '../components/Extras';
import { QuotesTab } from '../components/Platform';

type Tab = 'invoices' | 'payments' | 'unbilled' | 'ageing' | 'retainers' | 'quotes';

interface Summary {
  outstanding: number;
  overdue: number;
  overdue_count: number;
  invoiced_month: number;
  received_month: number;
  unbilled_count: number;
  unbilled_value: number;
}
interface AgeingRow {
  client_id: number;
  client_name: string;
  lead_code: string;
  current: number;
  d30: number;
  d60: number;
  d90: number;
  d90p: number;
  total: number;
  invoices: number;
  oldest_days: number;
}

export function BillingPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'invoices';
  const setTab = (t: Tab) => setParams((p) => { p.set('tab', t); return p; }, { replace: true });
  const [newOpen, setNewOpen] = useState<{ clientId?: number; taskIds?: number[] } | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState<number | null>(() => Number(params.get('invoice')) || null);

  const sumQ = useQuery({ queryKey: ['billing', 'summary'], queryFn: () => api<Summary>('/billing/summary') });
  const s = sumQ.data;

  return (
    <div className="page stack">
      <PageHead
        title="Billing"
        actions={
          <>
            <button type="button" className="btn" onClick={() => setPayOpen(true)}>
              <IndianRupee size={15} strokeWidth={1.75} /> Record payment
            </button>
            <button type="button" className="btn primary" onClick={() => setNewOpen({})}>
              <Plus size={15} strokeWidth={1.75} /> New invoice
            </button>
          </>
        }
      />

      <div className="kpis">
        <button type="button" className="kpi" onClick={() => setTab('ageing')}>
          <div className="v">{inr(s?.outstanding ?? 0)}</div>
          <div className="k">Outstanding</div>
        </button>
        <button type="button" className={`kpi${s?.overdue ? ' alert' : ''}`} onClick={() => { setTab('invoices'); setParams((p) => { p.set('tab', 'invoices'); p.set('status', 'overdue'); return p; }); }}>
          <div className="v">{inr(s?.overdue ?? 0)}</div>
          <div className="k">Overdue · {s?.overdue_count ?? 0} invoices</div>
        </button>
        <div className="kpi">
          <div className="v">{inr(s?.invoiced_month ?? 0)}</div>
          <div className="k">Invoiced this month</div>
        </div>
        <div className="kpi">
          <div className="v">{inr(s?.received_month ?? 0)}</div>
          <div className="k">Received this month</div>
        </div>
        <button type="button" className="kpi auto" onClick={() => setTab('unbilled')}>
          <div className="v">{s?.unbilled_count ?? 0}</div>
          <div className="k">Completed tasks not billed{s?.unbilled_value ? ` · ${inr(s.unbilled_value)} fees` : ''}</div>
        </button>
      </div>

      <div className="panel">
        <div className="tabs" style={{ padding: '0 16px' }}>
          <button type="button" aria-selected={tab === 'invoices'} onClick={() => setTab('invoices')}>Invoices</button>
          <button type="button" aria-selected={tab === 'payments'} onClick={() => setTab('payments')}>Payments received</button>
          <button type="button" aria-selected={tab === 'unbilled'} onClick={() => setTab('unbilled')}>
            Ready to bill <span className="count">{s?.unbilled_count ?? ''}</span>
          </button>
          <button type="button" aria-selected={tab === 'ageing'} onClick={() => setTab('ageing')}>Outstanding by age</button>
          <button type="button" aria-selected={tab === 'retainers'} onClick={() => setTab('retainers')}>Retainers</button>
          <button type="button" aria-selected={tab === 'quotes'} onClick={() => setTab('quotes')}>Quotations</button>
        </div>
        {tab === 'invoices' && <InvoicesTab onOpen={setActiveInvoice} canExport={can('export')} />}
        {tab === 'payments' && <PaymentsTab onOpenInvoice={setActiveInvoice} canExport={can('export')} />}
        {tab === 'unbilled' && <UnbilledTab onBill={(clientId, taskIds) => setNewOpen({ clientId, taskIds })} />}
        {tab === 'ageing' && <AgeingTab canExport={can('export')} />}
        {tab === 'retainers' && <RetainerPlans />}
        {tab === 'quotes' && <QuotesTab />}
      </div>

      <InvoiceFormModal
        open={!!newOpen}
        onClose={() => setNewOpen(null)}
        defaultClientId={newOpen?.clientId}
        defaultTaskIds={newOpen?.taskIds}
        onCreated={(d) => setActiveInvoice(d.invoice.id)}
      />
      <PaymentModal open={payOpen} onClose={() => setPayOpen(false)} clientId={null} />
      <InvoiceDrawer invoiceId={activeInvoice} onClose={() => setActiveInvoice(null)} />
    </div>
  );
}

function InvoicesTab({ onOpen, canExport }: { onOpen: (id: number) => void; canExport: boolean }) {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  useEffect(() => setPage(1), [status, q, from, to, limit]);

  const list = useQuery({
    queryKey: ['billing', 'invoices', { status, q, from, to, page, limit }],
    queryFn: () =>
      api<{ rows: InvoiceRow[]; summary: { total: number; amount: number; balance: number }; total: number; pages: number }>(
        `/billing/invoices${qs({ status, q, from, to, page, limit })}`,
      ),
  });
  const rows = list.data?.rows || [];
  const today = new Date().toISOString().slice(0, 10);

  const exportXlsx = async () => {
    try {
      const all = await api<{ rows: InvoiceRow[] }>(`/billing/invoices${qs({ status, q, from, to })}`);
      await downloadExcel('invoices', [{
        name: 'Invoices',
        columns: [
          { key: 'invoice_no', label: 'Invoice no', width: 18 }, { key: 'invoice_date', label: 'Date', type: 'date' }, { key: 'client_name', label: 'Client', width: 32 },
          { key: 'bill_to_gstin', label: 'GSTIN', width: 18 }, { key: 'place_of_supply', label: 'POS' }, { key: 'subtotal', label: 'Taxable', type: 'number' },
          { key: 'cgst', label: 'CGST', type: 'number' }, { key: 'sgst', label: 'SGST', type: 'number' }, { key: 'igst', label: 'IGST', type: 'number' },
          { key: 'total', label: 'Total', type: 'number' }, { key: 'amount_paid', label: 'Received', type: 'number' }, { key: 'balance', label: 'Balance', type: 'number' },
          { key: 'due_date', label: 'Due', type: 'date' }, { key: 'status', label: 'Status' },
        ],
        rows: all.rows as any,
      }]);
    } catch (e: any) { toast.error(e.message); }
  };

  return (
    <>
      <div className="filters">
        <input className="input grow" placeholder="Search invoice no, client, lead code" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={status} onChange={(e) => setParams((p) => { e.target.value ? p.set('status', e.target.value) : p.delete('status'); return p; }, { replace: true })}>
          <option value="">All invoices</option>
          <option value="open">Unpaid (any)</option>
          <option value="overdue">Overdue</option>
          <option value="Issued">Issued</option>
          <option value="Partially paid">Partially paid</option>
          <option value="Paid">Paid</option>
          <option value="Cancelled">Cancelled</option>
        </select>
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        {canExport && (
          <button type="button" className="btn sm" onClick={exportXlsx}>
            <Download size={14} strokeWidth={1.5} /> Excel
          </button>
        )}
      </div>
      {list.error && <div className="panel-body"><ErrorBox error={list.error} onRetry={() => list.refetch()} /></div>}
      {list.isLoading ? (
        <LoadingTable cols={7} rows={8} />
      ) : !rows.length ? (
        <EmptyState title="No invoices" desc="Create an invoice from completed work under “Ready to bill”, or with New invoice." />
      ) : (
        <>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Client</th>
                  <th>Date</th>
                  <th>Due</th>
                  <th className="num">Total</th>
                  <th className="num">Balance</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const overdue = r.balance > 0 && r.due_date && r.due_date < today;
                  return (
                    <tr key={r.id} className="clickable" onClick={() => onOpen(r.id)} style={{ cursor: 'pointer' }}>
                      <td className="mono nowrap">{r.invoice_no}</td>
                      <td>
                        <div className="cell-title">{r.client_name}</div>
                        <div className="cell-sub mono">{r.lead_code}</div>
                      </td>
                      <td className="nowrap">{fmtDate(r.invoice_date)}</td>
                      <td className="nowrap" style={overdue ? { color: 'var(--bad)' } : undefined}>{fmtDate(r.due_date)}</td>
                      <td className="num">{inr(r.total)}</td>
                      <td className="num">{r.status === 'Cancelled' ? '—' : inr(r.balance)}</td>
                      <td><StatusPill value={overdue ? 'Overdue' : r.status} tone={overdue ? 'bad' : undefined} /></td>
                      <td className="num">
                        <button type="button" className="btn ghost sm icon" aria-label="Print" onClick={(e) => { e.stopPropagation(); openInvoicePrint(r.id); }}>
                          <Printer size={14} strokeWidth={1.5} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="row small muted" style={{ padding: '8px 16px' }}>
            {list.data?.summary.total} invoices · billed {inr(list.data?.summary.amount)} · unpaid {inr(list.data?.summary.balance)}
          </div>
          <Pagination page={page} limit={limit} total={list.data?.total ?? 0} pages={list.data?.pages ?? 1} onPage={setPage} onLimit={setLimit} />
        </>
      )}
    </>
  );
}

function PaymentsTab({ onOpenInvoice, canExport }: { onOpenInvoice: (id: number) => void; canExport: boolean }) {
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  useEffect(() => setPage(1), [q, from, to, limit]);
  const list = useQuery({
    queryKey: ['billing', 'payments', { q, from, to, page, limit }],
    queryFn: () => api<{ rows: PaymentRow[]; summary: { total: number; amount: number }; total: number; pages: number }>(`/billing/payments${qs({ q, from, to, page, limit })}`),
  });
  const rows = list.data?.rows || [];
  const exportXlsx = async () => {
    try {
      const all = await api<{ rows: PaymentRow[] }>(`/billing/payments${qs({ q, from, to })}`);
      await downloadExcel('payments', [{
        name: 'Payments',
        columns: [
          { key: 'receipt_no', label: 'Receipt', width: 18 }, { key: 'paid_on', label: 'Date', type: 'date' }, { key: 'client_name', label: 'Client', width: 32 },
          { key: 'invoice_no', label: 'Invoice', width: 18 }, { key: 'mode', label: 'Mode', width: 20 }, { key: 'reference', label: 'Reference', width: 20 },
          { key: 'amount', label: 'Amount', type: 'number' }, { key: 'voided', label: 'Void (1 = yes)', type: 'number' },
        ],
        rows: all.rows as any,
      }]);
    } catch (e: any) { toast.error(e.message); }
  };
  return (
    <>
      <div className="filters">
        <input className="input grow" placeholder="Search receipt, UTR, client, invoice" value={q} onChange={(e) => setQ(e.target.value)} />
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        {canExport && (
          <button type="button" className="btn sm" onClick={exportXlsx}>
            <Download size={14} strokeWidth={1.5} /> Excel
          </button>
        )}
      </div>
      {list.isLoading ? (
        <LoadingTable cols={6} rows={8} />
      ) : !rows.length ? (
        <EmptyState title="No payments recorded" />
      ) : (
        <>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Receipt</th>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Against</th>
                  <th>Mode</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} style={p.voided ? { opacity: 0.55 } : undefined}>
                    <td>
                      <div className="mono">{p.receipt_no}</div>
                      {p.voided ? <div className="cell-sub">Void · {p.void_reason}</div> : null}
                    </td>
                    <td className="nowrap">{fmtDate(p.paid_on)}</td>
                    <td>
                      <Link className="cell-title" to={`/clients/${p.client_id}`}>{p.client_name}</Link>
                    </td>
                    <td>
                      {p.invoice_id ? (
                        <button type="button" className="cell-btn mono" onClick={() => onOpenInvoice(p.invoice_id!)}>{p.invoice_no}</button>
                      ) : (
                        <span className="muted small">On account</span>
                      )}
                    </td>
                    <td>
                      <div className="nowrap">{p.mode}</div>
                      {p.reference && <div className="cell-sub mono">{p.reference}</div>}
                    </td>
                    <td className="num">{p.voided ? <s>{inr(p.amount)}</s> : inr(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row small muted" style={{ padding: '8px 16px' }}>
            {list.data?.summary.total} receipts · {inr(list.data?.summary.amount)} received (excluding void)
          </div>
          <Pagination page={page} limit={limit} total={list.data?.total ?? 0} pages={list.data?.pages ?? 1} onPage={setPage} onLimit={setLimit} />
        </>
      )}
    </>
  );
}

function UnbilledTab({ onBill }: { onBill: (clientId: number, taskIds: number[]) => void }) {
  const q = useQuery({ queryKey: ['billing', 'unbilled', 'all'], queryFn: () => api<{ rows: UnbilledTask[] }>('/billing/unbilled') });
  const rows = q.data?.rows || [];
  const groups = new Map<number, UnbilledTask[]>();
  for (const r of rows) groups.set(r.client_id, [...(groups.get(r.client_id) || []), r]);
  if (q.isLoading) return <LoadingTable cols={5} rows={8} />;
  if (!rows.length) return <EmptyState title="Nothing waiting to be billed" desc="Completed tasks that are not on an invoice appear here." />;
  return (
    <div className="table-wrap">
      <table className="t">
        <thead>
          <tr>
            <th>Client</th>
            <th>Completed work</th>
            <th className="num">Fees on tasks</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {[...groups.entries()].map(([cid, ts]) => (
            <tr key={cid}>
              <td>
                <Link className="cell-title" to={`/clients/${cid}`}>{ts[0].client_name}</Link>
                <div className="cell-sub mono">{ts[0].lead_code}</div>
              </td>
              <td>
                <div className="cell-clip" title={ts.map((t) => `${t.reference_no} ${t.nature_of_work}`).join('\n')}>
                  {ts.length} task{ts.length === 1 ? '' : 's'}: {ts.map((t) => t.nature_of_work).join(', ')}
                </div>
                <div className="cell-sub">Oldest completed {fmtDate(ts.map((t) => t.completed_at).filter(Boolean).sort()[0] || null)}</div>
              </td>
              <td className="num">
                {inr(ts.reduce((s, t) => s + (t.fee_amount || 0), 0))}
                {ts.some((t) => !t.fee_amount) && <div className="cell-sub">{ts.filter((t) => !t.fee_amount).length} without a fee</div>}
              </td>
              <td className="num">
                <button type="button" className="btn sm primary" onClick={() => onBill(cid, ts.map((t) => t.id))}>
                  Create invoice
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AgeingTab({ canExport }: { canExport: boolean }) {
  const q = useQuery({ queryKey: ['billing', 'ageing'], queryFn: () => api<{ rows: AgeingRow[]; totals: Record<string, number> }>('/billing/ageing') });
  const rows = q.data?.rows || [];
  const t = q.data?.totals || {};
  if (q.isLoading) return <LoadingTable cols={7} rows={8} />;
  if (!rows.length) return <EmptyState title="No outstanding invoices" />;
  return (
    <>
      {canExport && (
        <div className="filters">
          <div className="spacer" />
          <button
            type="button"
            className="btn sm"
            onClick={() =>
              downloadExcel('outstanding-ageing', [{
                name: 'Ageing',
                columns: [
                  { key: 'client_name', label: 'Client', width: 32 }, { key: 'lead_code', label: 'Lead code', width: 14 }, { key: 'current', label: 'Not due', type: 'number' },
                  { key: 'd30', label: '1–30 days', type: 'number' }, { key: 'd60', label: '31–60 days', type: 'number' }, { key: 'd90', label: '61–90 days', type: 'number' },
                  { key: 'd90p', label: '90+ days', type: 'number' }, { key: 'total', label: 'Total', type: 'number' },
                ],
                rows: rows as any,
              }]).catch((e) => toast.error(e.message))
            }
          >
            <Download size={14} strokeWidth={1.5} /> Excel
          </button>
        </div>
      )}
      <div className="table-wrap">
        <table className="t">
          <thead>
            <tr>
              <th>Client</th>
              <th className="num">Not yet due</th>
              <th className="num">1–30 days</th>
              <th className="num">31–60 days</th>
              <th className="num">61–90 days</th>
              <th className="num">90+ days</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.client_id}>
                <td>
                  <Link className="cell-title" to={`/clients/${r.client_id}?tab=billing`}>{r.client_name}</Link>
                  <div className="cell-sub">{r.invoices} invoice{r.invoices === 1 ? '' : 's'}{r.oldest_days > 0 ? ` · oldest ${r.oldest_days} days overdue` : ''}</div>
                </td>
                <td className="num">{r.current ? inr(r.current) : '—'}</td>
                <td className="num">{r.d30 ? inr(r.d30) : '—'}</td>
                <td className="num">{r.d60 ? inr(r.d60) : '—'}</td>
                <td className="num" style={r.d90 ? { color: 'var(--bad)' } : undefined}>{r.d90 ? inr(r.d90) : '—'}</td>
                <td className="num" style={r.d90p ? { color: 'var(--bad)', fontWeight: 600 } : undefined}>{r.d90p ? inr(r.d90p) : '—'}</td>
                <td className="num"><b>{inr(r.total)}</b></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Total</th>
              <th className="num">{inr(t.current)}</th>
              <th className="num">{inr(t.d30)}</th>
              <th className="num">{inr(t.d60)}</th>
              <th className="num">{inr(t.d90)}</th>
              <th className="num">{inr(t.d90p)}</th>
              <th className="num">{inr(t.total)}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}
