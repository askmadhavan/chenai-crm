// Client portal (served at /portal). Separate sign-in from staff; talks only to /api/portal/*.
import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, LogOut, Printer, Send, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { fmtDate, fmtMonth } from '../lib/format';
import { inr } from '../lib/billing';
import { BrandMark, EmptyState, LoadingTable, StatusPill } from '../components/ui';

interface Me { user: { id: number; name: string; email: string } | null; client?: { name: string; lead_code: string }; firm?: string; demo?: { email: string; password: string } | null }
interface Summary {
  client: { name: string; lead_code: string; entity_type: string; pan: string | null; gstin: string | null; cin: string | null; kyc_status: string | null };
  fy: string;
  open: { id: number; reference_no: string; nature_of_work: string; status: string; due_date: string | null; period_month: string | null; period_fy: string | null }[];
  completed: { id: number; reference_no: string; nature_of_work: string; completed_at: string | null; period_month: string | null; period_fy: string | null; srn: string | null }[];
  gst: { period: string; return_type: string; status: string }[];
  invoices: { id: number; invoice_no: string; invoice_date: string; due_date: string | null; total: number; amount_paid: number; status: string; balance: number; pay_link_url: string | null }[];
  online_payments: boolean;
  documents: { id: number; category: string; filename: string; size: number; uploaded_at: string; from_client: number }[];
  pay: { upi_id: string; bank_name: string; account_name: string; account_no: string; ifsc: string };
}

// The status wording shown to clients: internal steps are summarised.
const clientStatus = (s: string) => s === 'Docs not received' ? 'Waiting for your documents' : s === 'Amount not received' ? 'Waiting for payment'
  : s === 'Confirmation pending from client' ? 'Waiting for your confirmation' : 'In progress';

export function PortalApp() {
  const me = useQuery({ queryKey: ['portal', 'me'], queryFn: () => api<Me>('/portal/me'), retry: false });
  const invite = new URLSearchParams(window.location.search).get('token');
  if (me.isLoading) return <div className="page"><LoadingTable cols={3} rows={6} /></div>;
  if (!me.data?.user) return invite && window.location.pathname.startsWith('/portal/invite') ? <AcceptInvite token={invite} /> : <PortalLogin demo={me.data?.demo} />;
  return <PortalHome me={me.data} />;
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="login-wrap" style={{ gridTemplateColumns: '1fr' }}>
      <div className="login-form"><div className="login-card">{children}</div></div>
    </div>
  );
}

function PortalLogin({ demo }: { demo?: { email: string; password: string } | null }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const m = useMutation({
    mutationFn: () => api('/portal/login', { method: 'POST', body: { email, password } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal', 'me'] }),
    onError: (e: Error) => setErr(e.message),
  });
  return (
    <Card>
      <form onSubmit={(e) => { e.preventDefault(); setErr(''); m.mutate(); }}>
        <div className="login-card-brand"><BrandMark size={28} /><span>Client portal</span></div>
        <div><h2>Sign in</h2><p className="muted" style={{ marginTop: 6 }}>See your filings, invoices and documents, and send documents to your accountant.</p></div>
        {err && <div className="error-box"><span className="small">{err}</span></div>}
        <div className="field"><label htmlFor="p-email">Email</label><input id="p-email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div className="field"><label htmlFor="p-pw">Password</label><input id="p-pw" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        <button type="submit" className="btn primary" style={{ height: 40 }} disabled={m.isPending}>{m.isPending ? 'Signing in…' : 'Sign in'}</button>
        <p className="small muted">No password yet? Use the invitation link your accountant sent you. Forgot it? Ask them for a new link.</p>
      </form>
      {demo && (
        <div className="demo-box">
          <div className="demo-box-title">Demo client login</div>
          <button type="button" className="demo-account" onClick={() => { setEmail(demo.email); setPassword(demo.password); }}>
            <span>Anand Textiles (client)</span><span className="small muted">{demo.email}</span>
          </button>
        </div>
      )}
    </Card>
  );
}

function AcceptInvite({ token }: { token: string }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const m = useMutation({
    mutationFn: () => api('/portal/accept-invite', { method: 'POST', body: { token, password: pw } }),
    onSuccess: () => { window.location.href = '/portal'; },
    onError: (e: Error) => setErr(e.message),
  });
  return (
    <Card>
      <form onSubmit={(e) => { e.preventDefault(); if (pw !== pw2) return setErr('The passwords do not match'); setErr(''); m.mutate(); }}>
        <div className="login-card-brand"><BrandMark size={28} /><span>Client portal</span></div>
        <div><h2>Set your password</h2><p className="muted" style={{ marginTop: 6 }}>At least 8 characters, with letters and numbers.</p></div>
        {err && <div className="error-box"><span className="small">{err}</span></div>}
        <div className="field"><label htmlFor="p-new">New password</label><input id="p-new" className="input" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></div>
        <div className="field"><label htmlFor="p-new2">Repeat password</label><input id="p-new2" className="input" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></div>
        <button type="submit" className="btn primary" style={{ height: 40 }} disabled={m.isPending}>Continue</button>
      </form>
    </Card>
  );
}

function PortalHome({ me }: { me: Me }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'summary'], queryFn: () => api<Summary>('/portal/summary') });
  const logout = useMutation({ mutationFn: () => api('/portal/logout', { method: 'POST', body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ['portal'] }) });
  const d = q.data;
  const due = d?.invoices.filter((i) => i.balance > 0) || [];
  const totalDue = due.reduce((s, i) => s + i.balance, 0);
  const gstMonths = Array.from(new Set(d?.gst.map((g) => g.period) || [])).sort();
  const gstTypes = Array.from(new Set(d?.gst.map((g) => g.return_type) || []));

  return (
    <div style={{ minHeight: '100vh', background: 'var(--ground)' }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, height: 48, padding: '0 16px', background: 'var(--appbar, #0A2A66)', color: '#fff' }}>
        <BrandMark size={24} inverse />
        <b style={{ fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{me.firm} · Client portal</b>
        <div className="spacer" />
        <span className="small" style={{ color: 'rgba(255,255,255,.85)', whiteSpace: 'nowrap' }}>{me.user!.name}</span>
        <button type="button" className="btn sm" onClick={() => logout.mutate()}><LogOut size={14} /> Sign out</button>
      </header>
      <div className="page stack" style={{ maxWidth: 1100, margin: '0 auto' }}>
        <div className="page-head"><div><h1>{me.client?.name}</h1><div className="sub mono">{me.client?.lead_code}</div></div></div>
        {q.isLoading || !d ? <LoadingTable cols={3} rows={8} /> : (
          <>
            <div className="kpis">
              <div className="kpi"><div className="v">{d.open.length}</div><div className="k">Work in progress</div></div>
              <div className={`kpi${d.open.some((t) => t.status === 'Docs not received') ? ' alert' : ''}`}>
                <div className="v">{d.open.filter((t) => t.status === 'Docs not received' || t.status === 'Confirmation pending from client').length}</div>
                <div className="k">Waiting on you</div>
              </div>
              <div className={`kpi${totalDue ? ' alert' : ''}`}><div className="v">{inr(totalDue)}</div><div className="k">Amount due · {due.length} invoice{due.length === 1 ? '' : 's'}</div></div>
              <div className="kpi"><div className="v">{d.completed.length}</div><div className="k">Recently completed</div></div>
            </div>

            <div className="panel">
              <div className="panel-head"><h2>Work in progress</h2></div>
              {!d.open.length ? <div className="panel-body small muted">Nothing pending right now.</div> : (
                <div className="table-wrap"><table className="t">
                  <thead><tr><th>Work</th><th>Period</th><th>Due</th><th>Status</th></tr></thead>
                  <tbody>{d.open.map((t) => (
                    <tr key={t.id}><td>{t.nature_of_work}<div className="cell-sub mono">{t.reference_no}</div></td>
                      <td>{t.period_month ? fmtMonth(t.period_month) : t.period_fy ? `FY ${t.period_fy}` : '—'}</td>
                      <td className="nowrap">{fmtDate(t.due_date)}</td>
                      <td><StatusPill value={clientStatus(t.status)} tone={t.status === 'Docs not received' || t.status === 'Confirmation pending from client' ? 'warn' : 'info'} /></td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </div>

            <div className="panel">
              <div className="panel-head"><h2>Invoices</h2></div>
              {!d.invoices.length ? <div className="panel-body small muted">No invoices yet.</div> : (
                <div className="table-wrap"><table className="t">
                  <thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th className="num">Amount</th><th className="num">Balance</th><th>Status</th><th /></tr></thead>
                  <tbody>{d.invoices.map((i) => (
                    <tr key={i.id}>
                      <td className="mono">{i.invoice_no}</td><td className="nowrap">{fmtDate(i.invoice_date)}</td><td className="nowrap">{fmtDate(i.due_date)}</td>
                      <td className="num">{inr(i.total)}</td><td className="num">{inr(i.balance)}</td><td><StatusPill value={i.status} /></td>
                      <td className="num nowrap">
                        {d.online_payments && i.balance > 0 && <PayOnline invoiceId={i.id} />}
                        <a className="btn ghost sm icon" aria-label="View and pay" href={`/api/portal/invoices/${i.id}/print`} target="_blank" rel="noopener"><Printer size={14} /></a>
                        <a className="btn ghost sm icon" aria-label="Download PDF" href={`/api/portal/invoices/${i.id}/pdf`}><Download size={14} /></a>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
              {totalDue > 0 && (d.pay.upi_id || d.pay.account_no) && (
                <div className="panel-body small" style={{ borderTop: '1px solid var(--border)' }}>
                  <b>How to pay:</b> open an invoice to scan its UPI QR code{d.pay.upi_id ? <> or pay to UPI <span className="mono">{d.pay.upi_id}</span></> : null}
                  {d.pay.account_no ? <>; bank transfer to {d.pay.account_name || d.pay.bank_name}, A/c <span className="mono">{d.pay.account_no}</span>, IFSC <span className="mono">{d.pay.ifsc}</span></> : null}.
                  Please mention the invoice number. Payments are updated here once we receive them.
                </div>
              )}
            </div>

            {gstMonths.length > 0 && (
              <div className="panel">
                <div className="panel-head"><h2>GST returns · FY {d.fy}</h2></div>
                <div className="table-wrap"><table className="t dense">
                  <thead><tr><th>Return</th>{gstMonths.map((m) => <th key={m}>{fmtMonth(m)}</th>)}</tr></thead>
                  <tbody>{gstTypes.map((rt) => (
                    <tr key={rt}><td className="mono">{rt}</td>{gstMonths.map((m) => {
                      const g = d.gst.find((x) => x.period === m && x.return_type === rt);
                      return <td key={m}>{g ? <StatusPill value={g.status} /> : <span className="faint">—</span>}</td>;
                    })}</tr>
                  ))}</tbody>
                </table></div>
              </div>
            )}

            <PortalQuotes />

            <div className="grid g2">
              <DocumentsPanel docs={d.documents} />
              <MessagePanel />
            </div>

            <div className="panel">
              <div className="panel-head"><h2>Completed recently</h2></div>
              {!d.completed.length ? <div className="panel-body small muted">Nothing yet.</div> : (
                <div className="table-wrap"><table className="t dense">
                  <tbody>{d.completed.map((t) => (
                    <tr key={t.id}><td>{t.nature_of_work}{t.srn ? <div className="cell-sub mono">SRN {t.srn}</div> : null}</td>
                      <td>{t.period_month ? fmtMonth(t.period_month) : t.period_fy ? `FY ${t.period_fy}` : ''}</td>
                      <td className="nowrap num">{fmtDate(t.completed_at)}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function DocumentsPanel({ docs }: { docs: Summary['documents'] }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const up = useMutation({
    mutationFn: (files: File[]) => { const fd = new FormData(); files.forEach((f) => fd.append('files', f, f.name)); if (note) fd.append('note', note); return api('/portal/documents', { method: 'POST', formData: fd }); },
    onSuccess: () => { toast.success('Uploaded. Your accountant has been notified.'); setNote(''); qc.invalidateQueries({ queryKey: ['portal', 'summary'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="panel">
      <div className="panel-head"><h2>Documents</h2><div className="spacer" />
        <button type="button" className="btn sm primary" disabled={up.isPending} onClick={() => input.current?.click()}><Upload size={14} /> {up.isPending ? 'Uploading…' : 'Upload'}</button>
        <input ref={input} type="file" multiple hidden onChange={(e) => { const f = Array.from(e.target.files || []).slice(0, 10); if (f.length) up.mutate(f); e.target.value = ''; }} />
      </div>
      <div className="panel-body stack-sm">
        <input className="input" placeholder="Optional note for your upload, e.g. “November bank statement”" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        {!docs.length ? <EmptyState title="No documents yet" /> : (
          <ul className="timeline">{docs.map((x) => (
            <li key={x.id} style={{ gridTemplateColumns: '1fr auto' }}>
              <div className="row" style={{ gap: 6, minWidth: 0 }}><FileText size={14} className="muted" /><span className="cell-clip">{x.filename}</span>
                <span className="small muted">{x.from_client ? 'from you' : x.category} · {fmtDate(x.uploaded_at)}</span></div>
              <a className="btn ghost sm icon" aria-label="Download" href={`/api/portal/documents/${x.id}/download`}><Download size={14} /></a>
            </li>
          ))}</ul>
        )}
      </div>
    </div>
  );
}

function MessagePanel() {
  const [body, setBody] = useState('');
  const m = useMutation({
    mutationFn: () => api('/portal/messages', { method: 'POST', body: { body } }),
    onSuccess: () => { toast.success('Message sent to your accountant'); setBody(''); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="panel">
      <div className="panel-head"><h2>Message your accountant</h2></div>
      <form className="panel-body stack-sm" onSubmit={(e) => { e.preventDefault(); if (body.trim()) m.mutate(); }}>
        <textarea className="input" rows={5} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Questions, instructions or anything we should know" />
        <div className="row"><div className="spacer" /><button type="submit" className="btn primary sm" disabled={!body.trim() || m.isPending}><Send size={14} /> Send</button></div>
      </form>
    </div>
  );
}

function PayOnline({ invoiceId }: { invoiceId: number }) {
  const m = useMutation({
    mutationFn: () => api<{ url: string }>(`/portal/invoices/${invoiceId}/pay`, { method: 'POST', body: {} }),
    onSuccess: (r) => { window.location.href = r.url; },
    onError: (e: Error) => toast.error(e.message),
  });
  return <button type="button" className="btn primary sm" disabled={m.isPending} onClick={() => m.mutate()} style={{ marginRight: 4 }}>{m.isPending ? 'Opening…' : 'Pay online'}</button>;
}

function PortalQuotes() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'quotes'], queryFn: () => api<{ rows: { id: number; quote_no: string; quote_date: string; valid_until: string | null; total: number; status: string }[] }>('/portal/quotes') });
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: string }) => api(`/portal/quotes/${id}/decision`, { method: 'POST', body: { decision } }),
    onSuccess: (_r, v) => { toast.success(v.decision === 'Accepted' ? 'Thank you. We have been notified and will start the work.' : 'Noted. We have been notified.'); qc.invalidateQueries({ queryKey: ['portal', 'quotes'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!q.data?.rows.length) return null;
  return (
    <div className="panel">
      <div className="panel-head"><h2>Quotations</h2></div>
      <div className="table-wrap"><table className="t">
        <thead><tr><th>Quotation</th><th>Date</th><th>Valid until</th><th className="num">Amount</th><th>Status</th><th /></tr></thead>
        <tbody>{q.data.rows.map((r) => (
          <tr key={r.id}>
            <td className="mono">{r.quote_no}</td><td className="nowrap">{fmtDate(r.quote_date)}</td><td className="nowrap">{fmtDate(r.valid_until)}</td>
            <td className="num">{inr(r.total)}</td><td><StatusPill value={r.status === 'Sent' ? 'Awaiting your reply' : r.status} tone={r.status === 'Accepted' ? 'good' : r.status === 'Declined' ? 'bad' : 'warn'} /></td>
            <td className="num nowrap">
              <a className="btn ghost sm icon" aria-label="View quotation" href={`/api/portal/quotes/${r.id}/print`} target="_blank" rel="noopener"><Printer size={14} /></a>
              {r.status === 'Sent' && <>
                <button type="button" className="btn ghost sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'Declined' })}>Decline</button>
                <button type="button" className="btn primary sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'Accepted' })}>Accept</button>
              </>}
            </td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}
