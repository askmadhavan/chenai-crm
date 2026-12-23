// Notifications bell, bulk-action bars, time log, quotations, online payments and integrations settings.
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, Copy, Download, Plus, Printer, Send, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime } from '../lib/format';
import { inr, previewTotals, useBillingMeta } from '../lib/billing';
import type { ClientListRow } from '../lib/types';
import { Drawer, EmptyState, LoadingTable, Modal, StatusPill } from './ui';

// ---------------------------------------------------------------- notifications
interface Notification { id: number; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

export function NotificationBell() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ rows: Notification[]; unread: number }>('/notifications'), refetchInterval: 60_000 });
  const prefs = useQuery({ queryKey: ['auth', 'preferences'], queryFn: () => api<{ notify_digest: boolean }>('/auth/preferences'), enabled: open });
  const read = useMutation({ mutationFn: (ids?: number[]) => api('/notifications/read', { method: 'POST', body: { ids } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const digest = useMutation({
    mutationFn: (v: boolean) => api('/auth/preferences', { method: 'PUT', body: { notify_digest: v } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth', 'preferences'] }),
  });
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  const unread = q.data?.unread ?? 0;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="appbar-icon" aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`} onClick={() => setOpen((v) => !v)} style={{ position: 'relative' }}>
        <Bell size={17} strokeWidth={1.6} />
        {unread > 0 && (
          <span style={{ position: 'absolute', top: 4, right: 4, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 8, background: '#C50F1F', color: '#fff', fontSize: 10.5, fontWeight: 600, lineHeight: '16px', textAlign: 'center' }}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="menu-pop notif-pop" role="dialog" aria-label="Notifications" style={{ width: 'min(380px, calc(100vw - 24px))', right: 0, maxHeight: '70vh', display: 'flex', flexDirection: 'column' }}>
          <div className="row notif-head" style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
            <b>Notifications</b>
            <div className="spacer" />
            {unread > 0 && <button type="button" className="btn ghost sm" onClick={() => read.mutate(undefined)}><CheckCheck size={14} /> Mark all read</button>}
          </div>
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {!q.data?.rows.length ? <div className="small muted" style={{ padding: 16 }}>Nothing yet. You'll be told here when work is assigned to you, completed, paid for, or when a client messages through the portal.</div> : q.data.rows.map((n) => (
              <button key={n.id} type="button" role="menuitem" className="notif-item" style={{ background: n.read_at ? 'transparent' : 'rgba(10,61,145,.05)' }}
                onClick={() => { if (!n.read_at) read.mutate([n.id]); setOpen(false); if (n.link) nav(n.link); }}>
                <div style={{ fontWeight: n.read_at ? 400 : 600 }}>{n.title}</div>
                {n.body && <div className="small muted" style={{ whiteSpace: 'normal' }}>{n.body}</div>}
                <div className="small faint">{fmtDateTime(n.created_at)}</div>
              </button>
            ))}
          </div>
          <label className="check small" style={{ padding: '8px 12px', borderTop: '1px solid var(--border)' }}>
            <input type="checkbox" checked={!!prefs.data?.notify_digest} disabled={!prefs.data} onChange={(e) => digest.mutate(e.target.checked)} />
            <span>Email me a morning digest of overdue and due-soon work</span>
          </label>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- bulk actions
export function BulkTasksBar({ ids, onDone }: { ids: number[]; onDone: () => void }) {
  const { meta, can } = useAuth();
  const qc = useQueryClient();
  const [assignee, setAssignee] = useState('');
  const [status, setStatus] = useState('');
  const [due, setDue] = useState('');
  const m = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ changed: number; skipped: number }>('/tasks/bulk', { method: 'POST', body: { ids, ...body } }),
    onSuccess: (r) => { toast.success(`${r.changed} task${r.changed === 1 ? '' : 's'} updated${r.skipped ? ` · ${r.skipped} unchanged` : ''}`); setAssignee(''); setStatus(''); setDue(''); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['overview'] }); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="filters" style={{ background: 'rgba(10,61,145,.05)' }}>
      <b className="small">{ids.length} selected</b>
      {can('reassign') && (
        <select className="input" value={assignee} onChange={(e) => { setAssignee(e.target.value); if (e.target.value) m.mutate({ assignee_id: Number(e.target.value) }); }}>
          <option value="">Reassign to…</option>
          {(meta?.users || []).filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      )}
      {can('edit') && (
        <>
          <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); if (e.target.value) m.mutate({ status: e.target.value }); }}>
            <option value="">Set status…</option>
            {(meta?.taskStatuses || []).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="New due date" />
          <button type="button" className="btn sm" disabled={!due || m.isPending} onClick={() => m.mutate({ due_date: due })}>Set due date</button>
        </>
      )}
      <div className="spacer" />
      <button type="button" className="btn ghost sm" onClick={onDone}><X size={14} /> Clear</button>
    </div>
  );
}

export function BulkClientsBar({ ids, onDone }: { ids: number[]; onDone: () => void }) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ changed: number }>('/clients/bulk', { method: 'POST', body: { ids, ...body } }),
    onSuccess: (r) => { toast.success(`${r.changed} client${r.changed === 1 ? '' : 's'} updated`); qc.invalidateQueries({ queryKey: ['clients'] }); onDone(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const users = (meta?.users || []).filter((u) => u.active);
  const pick = (field: string, label: string) => (
    <select className="input" value="" onChange={(e) => e.target.value && m.mutate({ [field]: Number(e.target.value) })}>
      <option value="">{label}</option>
      {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </select>
  );
  return (
    <div className="filters" style={{ background: 'rgba(10,61,145,.05)' }}>
      <b className="small">{ids.length} selected</b>
      {pick('assigned_to', 'Set owner…')}
      {pick('assigned_intern', 'Set intern…')}
      {pick('itr_preparer', 'Set ITR preparer…')}
      <div className="spacer" />
      <button type="button" className="btn ghost sm" onClick={onDone}><X size={14} /> Clear</button>
    </div>
  );
}

// ---------------------------------------------------------------- time tracking
interface TimeEntry { id: number; user_id: number; user_name: string; work_date: string; minutes: number; note: string | null; billable: number }
const hm = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;

export function TimeLog({ taskId }: { taskId: number }) {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const [hours, setHours] = useState('');
  const [note, setNote] = useState('');
  const [billable, setBillable] = useState(true);
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const q = useQuery({ queryKey: ['task', taskId, 'time'], queryFn: () => api<{ rows: TimeEntry[]; total_minutes: number; billable_minutes: number }>(`/tasks/${taskId}/time`) });
  const add = useMutation({
    mutationFn: () => {
      const [h, m] = hours.includes(':') ? hours.split(':').map(Number) : [Number(hours), 0];
      return api(`/tasks/${taskId}/time`, { method: 'POST', body: { minutes: Math.round(h * 60 + (m || 0)), work_date: day, note, billable } });
    },
    onSuccess: () => { setHours(''); setNote(''); qc.invalidateQueries({ queryKey: ['task', taskId, 'time'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const del = useMutation({ mutationFn: (id: number) => api(`/tasks/${taskId}/time/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['task', taskId, 'time'] }) });
  return (
    <section className="stack-sm">
      <div className="row">
        <h3>Time spent</h3>
        <div className="spacer" />
        {q.data && <span className="small muted">{hm(q.data.total_minutes)} total · {hm(q.data.billable_minutes)} billable</span>}
      </div>
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (hours) add.mutate(); }}>
        <input className="input" style={{ width: 92 }} placeholder="1.5 or 1:30" value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Hours" />
        <input className="input" style={{ width: 150 }} type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Date" />
        <input className="input" style={{ flex: 1, minWidth: 140 }} placeholder="What was done" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        <label className="check small"><input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} /> Billable</label>
        <button type="submit" className="btn sm" disabled={!hours || add.isPending}>Log</button>
      </form>
      {!!q.data?.rows.length && (
        <table className="t dense">
          <tbody>{q.data.rows.map((e) => (
            <tr key={e.id}>
              <td className="nowrap">{fmtDate(e.work_date)}</td><td>{e.user_name}</td>
              <td className="cell-clip">{e.note || '—'}{!e.billable && <span className="faint"> · non-billable</span>}</td>
              <td className="num nowrap">{hm(e.minutes)}</td>
              <td className="num">{(e.user_id === user?.id || can('edit')) && <button type="button" className="btn ghost sm icon" aria-label="Remove entry" onClick={() => del.mutate(e.id)}><Trash2 size={13} /></button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- quotations
interface QuoteRow { id: number; quote_no: string; client_id: number | null; lead_id: number | null; party_name: string; lead_code: string; quote_date: string; valid_until: string; total: number; status: string; sent_at: string | null; accepted_at: string | null; accepted_by: string | null; declined_reason: string | null; bill_to_email: string | null; supply_type: string; subtotal: number; cgst: number; sgst: number; igst: number; notes: string | null }
interface QuoteLine { id: number; description: string; sac: string | null; qty: number; rate: number; gst_rate: number; amount: number; tax: number; task_type_id: number | null; task_type_name: string | null }
interface QuoteDetail { quote: QuoteRow; lines: QuoteLine[]; tasks: { id: number; reference_no: string; nature_of_work: string; status: string }[] }

export function QuotesTab() {
  const [status, setStatus] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [active, setActive] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get('quote')) || null);
  const q = useQuery({ queryKey: ['quotes', status], queryFn: () => api<{ rows: QuoteRow[]; summary: { open_value: number; open_count: number; accepted_value: number; accepted: number; declined: number } }>(`/quotes${qs({ status })}`) });
  const s = q.data?.summary;
  return (
    <div>
      <div className="filters">
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All quotations</option>
          {['Draft', 'Sent', 'Accepted', 'Declined'].map((x) => <option key={x}>{x}</option>)}
        </select>
        {s && <span className="small muted">Awaiting reply {inr(s.open_value)} ({s.open_count}) · accepted {inr(s.accepted_value)} ({s.accepted}) · declined {s.declined}</span>}
        <div className="spacer" />
        <button type="button" className="btn sm primary" onClick={() => setNewOpen(true)}><Plus size={14} /> New quotation</button>
      </div>
      {q.isLoading ? <LoadingTable cols={6} rows={5} /> : !q.data?.rows.length ? (
        <EmptyState title="No quotations" desc="Send a fee proposal to a lead or client. When it's accepted, turn it into tasks in one step." />
      ) : (
        <div className="table-wrap"><table className="t">
          <thead><tr><th>Quotation</th><th>For</th><th>Date</th><th>Valid until</th><th className="num">Total</th><th>Status</th></tr></thead>
          <tbody>{q.data.rows.map((r) => (
            <tr key={r.id} className="clickable" onClick={() => setActive(r.id)}>
              <td className="mono">{r.quote_no}</td>
              <td><div className="cell-title">{r.party_name}</div><div className="cell-sub">{r.client_id ? 'Client' : 'Lead'} · <span className="mono">{r.lead_code}</span></div></td>
              <td className="nowrap">{fmtDate(r.quote_date)}</td><td className="nowrap">{fmtDate(r.valid_until)}</td>
              <td className="num">{inr(r.total)}</td><td><StatusPill value={r.status} tone={r.status === 'Accepted' ? 'good' : r.status === 'Declined' ? 'bad' : r.status === 'Sent' ? 'warn' : 'neutral'} /></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <QuoteFormModal open={newOpen} onClose={() => setNewOpen(false)} onCreated={setActive} />
      <QuoteDrawer quoteId={active} onClose={() => setActive(null)} />
    </div>
  );
}

export function QuoteFormModal({ open, onClose, leadId, clientId, onCreated }: { open: boolean; onClose: () => void; leadId?: number; clientId?: number; onCreated?: (id: number) => void }) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const bm = useBillingMeta(open);
  const [kind, setKind] = useState<'client' | 'lead'>('client');
  const [partyId, setPartyId] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<{ description: string; rate: string; gst_rate: number; task_type_id: string }[]>([]);
  useEffect(() => {
    if (!open) return;
    setKind(leadId ? 'lead' : 'client'); setPartyId(String(leadId ?? clientId ?? '')); setValidUntil(''); setNotes('');
    setLines([{ description: '', rate: '', gst_rate: bm.data?.settings.default_gst_rate ?? 18, task_type_id: '' }]);
  }, [open, leadId, clientId, bm.data]);
  const clientsQ = useQuery({ queryKey: ['clients', 'picker'], queryFn: () => api<{ rows: ClientListRow[] }>('/clients'), enabled: open && !leadId && !clientId && kind === 'client' });
  const leadsQ = useQuery({ queryKey: ['leads', 'picker'], queryFn: () => api<{ rows: { id: number; name: string; lead_code: string; status: string }[] }>('/leads?limit=500'), enabled: open && !leadId && !clientId && kind === 'lead' });
  const supply = bm.data?.settings.gst_registered ? 'intra' : 'none';
  const totals = previewTotals(lines.map((l) => ({ qty: 1, rate: Number(l.rate) || 0, gst_rate: l.gst_rate })), supply as any);
  const save = useMutation({
    mutationFn: () => api<{ quote: { id: number; quote_no: string } }>('/quotes', { method: 'POST', body: {
      [kind === 'client' ? 'client_id' : 'lead_id']: Number(partyId), valid_until: validUntil || undefined, notes,
      lines: lines.map((l) => ({ description: l.description, rate: Number(l.rate), gst_rate: l.gst_rate, task_type_id: l.task_type_id ? Number(l.task_type_id) : null })) } }),
    onSuccess: (r) => { toast.success(`Quotation ${r.quote.quote_no} saved as draft`); qc.invalidateQueries({ queryKey: ['quotes'] }); onClose(); onCreated?.(r.quote.id); },
    onError: (e: Error) => toast.error(e.message),
  });
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <Modal open={open} onClose={onClose} large title="New quotation" footer={<>
      <div className="spacer" style={{ alignSelf: 'center' }}><span className="muted small">Total (estimate) </span><b className="tnum">{inr(totals.total)}</b></div>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn primary" disabled={!partyId || save.isPending} onClick={() => save.mutate()}>Save draft</button>
    </>}>
      <div className="stack-sm">
        {!leadId && !clientId && (
          <div className="grid g3">
            <div className="field"><label>For</label>
              <div className="seg"><button type="button" aria-pressed={kind === 'client'} onClick={() => { setKind('client'); setPartyId(''); }}>Client</button><button type="button" aria-pressed={kind === 'lead'} onClick={() => { setKind('lead'); setPartyId(''); }}>Lead</button></div>
            </div>
            <div className="field span2"><label className="req">{kind === 'client' ? 'Client' : 'Lead'}</label>
              <select className="input" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                <option value="">Select…</option>
                {kind === 'client' ? (clientsQ.data?.rows || []).map((c) => <option key={c.id} value={c.id}>{c.name} · {c.lead_code}</option>)
                  : (leadsQ.data?.rows || []).filter((l) => l.status !== 'Dropped').map((l) => <option key={l.id} value={l.id}>{l.name} · {l.lead_code}</option>)}
              </select>
            </div>
          </div>
        )}
        <table className="t dense">
          <thead><tr><th>Service</th><th style={{ width: 200 }}>Creates task of type</th><th className="num" style={{ width: 120 }}>Fee (₹)</th>{supply !== 'none' && <th style={{ width: 92 }}>GST</th>}<th style={{ width: 36 }} /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><input className="input" value={l.description} maxLength={300} placeholder="e.g. Annual ROC filings (AOC-4, MGT-7A)" onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td><select className="input" value={l.task_type_id} onChange={(e) => set(i, { task_type_id: e.target.value })}>
                <option value="">General consultation</option>
                {(meta?.taskTypes || []).filter((t) => t.active && t.auto_kind !== 'gst').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select></td>
              <td><input className="input num" type="number" min={0} value={l.rate} onChange={(e) => set(i, { rate: e.target.value })} /></td>
              {supply !== 'none' && <td><select className="input" value={l.gst_rate} onChange={(e) => set(i, { gst_rate: Number(e.target.value) })}>{(bm.data?.gstRates || [0, 5, 12, 18, 28]).map((r) => <option key={r} value={r}>{r}%</option>)}</select></td>}
              <td><button type="button" className="btn ghost sm icon" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={13} /></button></td>
            </tr>
          ))}</tbody>
        </table>
        <div><button type="button" className="btn sm" onClick={() => setLines((ls) => [...ls, { description: '', rate: '', gst_rate: bm.data?.settings.default_gst_rate ?? 18, task_type_id: '' }])}><Plus size={14} /> Add line</button></div>
        <div className="grid g3">
          <div className="field"><label>Valid until</label><input className="input" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /><span className="hint">Blank = 30 days</span></div>
          <div className="field span2"><label>Notes / terms</label><input className="input" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Government fees at actuals; 50% advance" /></div>
        </div>
      </div>
    </Modal>
  );
}

export function QuoteDrawer({ quoteId, onClose }: { quoteId: number | null; onClose: () => void }) {
  const { meta, can } = useAuth();
  const qc = useQueryClient();
  const [assignee, setAssignee] = useState('');
  const [to, setTo] = useState('');
  const q = useQuery({ queryKey: ['quotes', 'detail', quoteId], queryFn: () => api<QuoteDetail>(`/quotes/${quoteId}`), enabled: !!quoteId });
  const d = q.data; const qt = d?.quote;
  useEffect(() => { if (qt) setTo(qt.bill_to_email || ''); }, [qt?.id]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['quotes'] });
  const send = useMutation({ mutationFn: () => api<{ status: string }>(`/quotes/${quoteId}/send`, { method: 'POST', body: { to } }), onSuccess: (r) => { toast.success(r.status === 'simulated' ? 'Logged (simulate mode)' : 'Quotation emailed'); refresh(); }, onError: (e: Error) => toast.error(e.message) });
  const decide = useMutation({ mutationFn: (decision: string) => api(`/quotes/${quoteId}/decision`, { method: 'POST', body: { decision } }), onSuccess: refresh, onError: (e: Error) => toast.error(e.message) });
  const tasks = useMutation({ mutationFn: () => api<{ tasks: unknown[] }>(`/quotes/${quoteId}/tasks`, { method: 'POST', body: { assignee_id: Number(assignee) } }), onSuccess: (r) => { toast.success(`${r.tasks.length} tasks created`); refresh(); qc.invalidateQueries({ queryKey: ['tasks'] }); }, onError: (e: Error) => toast.error(e.message) });
  return (
    <Drawer open={!!quoteId} onClose={onClose} title={qt ? <span className="mono">{qt.quote_no}</span> : 'Quotation'} subtitle={qt ? `${qt.party_name} · ${fmtDate(qt.quote_date)}` : undefined}
      footer={qt && <>
        <a className="btn" href={`/api/quotes/${qt.id}/print`} target="_blank" rel="noopener"><Printer size={14} /> Print</a>
        <a className="btn" href={`/api/quotes/${qt.id}/pdf`}><Download size={14} /> PDF</a>
        <div className="spacer" />
        {can('edit') && (qt.status === 'Sent' || qt.status === 'Draft') && <>
          <button type="button" className="btn" onClick={() => decide.mutate('Declined')}>Mark declined</button>
          <button type="button" className="btn" onClick={() => decide.mutate('Accepted')}>Mark accepted</button>
        </>}
      </>}>
      {!d || !qt ? <LoadingTable cols={3} rows={5} /> : (
        <div className="stack">
          <div className="kpis">
            <div className="kpi"><div className="v">{inr(qt.total)}</div><div className="k">Total incl. GST</div></div>
            <div className="kpi"><div className="v" style={{ fontSize: 18 }}><StatusPill value={qt.status} tone={qt.status === 'Accepted' ? 'good' : qt.status === 'Declined' ? 'bad' : qt.status === 'Sent' ? 'warn' : 'neutral'} /></div>
              <div className="k">{qt.accepted_by ? `${qt.status} by ${qt.accepted_by}` : qt.sent_at ? `Sent ${fmtDateTime(qt.sent_at)}` : 'Not sent yet'}</div></div>
            <div className="kpi"><div className="v" style={{ fontSize: 18 }}>{fmtDate(qt.valid_until)}</div><div className="k">Valid until</div></div>
          </div>
          {qt.declined_reason && <div className="callout small">Reason: {qt.declined_reason}</div>}
          <div className="table-wrap"><table className="t dense">
            <thead><tr><th>Service</th><th>Task type</th><th className="num">Fee</th><th className="num">GST</th></tr></thead>
            <tbody>{d.lines.map((l) => <tr key={l.id}><td>{l.description}</td><td className="small">{l.task_type_name || 'General consultation'}</td><td className="num">{inr(l.amount)}</td><td className="num">{inr(l.tax)}</td></tr>)}</tbody>
          </table></div>
          {(qt.status === 'Draft' || qt.status === 'Sent') && (
            <div className="stack-sm">
              <h3>Send to client</h3>
              <div className="row"><input className="input" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@example.com" />
                <button type="button" className="btn primary" disabled={!to || send.isPending} onClick={() => send.mutate()}><Send size={14} /> {qt.status === 'Sent' ? 'Resend' : 'Send'}</button></div>
              <p className="small muted">Emailed with the PDF attached.{qt.client_id ? ' The client can also accept it in the client portal.' : ''}</p>
            </div>
          )}
          {qt.status === 'Accepted' && (
            d.tasks.length ? (
              <div className="stack-sm"><h3>Tasks created</h3>
                <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{d.tasks.map((t) => <li key={t.id}><Link to={`/tasks?open=${t.id}`} onClick={onClose}><span className="mono">{t.reference_no}</span> {t.nature_of_work}</Link> · {t.status}</li>)}</ul></div>
            ) : can('create') && (
              <div className="stack-sm"><h3>Start the work</h3>
                <p className="small muted">Creates one task per line, with the quoted fee, so it appears under Ready to bill once completed.</p>
                <div className="row">
                  <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                    <option value="">Assign to…</option>{(meta?.users || []).filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                  <button type="button" className="btn primary" disabled={!assignee || tasks.isPending} onClick={() => tasks.mutate()}>Create {d.lines.length} task{d.lines.length === 1 ? '' : 's'}</button>
                </div>
              </div>
            )
          )}
          {qt.notes && <p className="small muted" style={{ whiteSpace: 'pre-line' }}>{qt.notes}</p>}
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- settings: online payments & integrations
export function OnlinePaymentsSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['billing', 'razorpay'], queryFn: () => api<{ enabled: boolean; key_id: string; has_secret: boolean; has_webhook_secret: boolean; configured: boolean }>('/billing/razorpay') });
  const [f, setF] = useState({ enabled: false, key_id: '', key_secret: '', webhook_secret: '' });
  useEffect(() => { if (q.data) setF({ enabled: q.data.enabled, key_id: q.data.key_id, key_secret: '', webhook_secret: '' }); }, [q.data]);
  const save = useMutation({ mutationFn: () => api('/billing/razorpay', { method: 'PUT', body: f }), onSuccess: () => { toast.success('Online payment settings saved'); qc.invalidateQueries({ queryKey: ['billing'] }); }, onError: (e: Error) => toast.error(e.message) });
  const hook = `${window.location.origin}/api/webhooks/razorpay`;
  return (
    <div className="panel">
      <div className="panel-head"><h2>Online payments (Razorpay)</h2><div className="spacer" />{q.data?.configured && <StatusPill value="On" tone="good" />}
        <button type="button" className="btn sm primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button></div>
      <div className="panel-body stack-sm">
        <p className="small muted">Adds a “Pay online” link (UPI, cards, netbanking) to emailed invoices, the printed invoice and the client portal. Paid links are recorded against the invoice automatically.</p>
        <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> <span>Turn on online payments</span></label>
        <div className="grid g3">
          <div className="field"><label>Key ID</label><input className="input mono" value={f.key_id} onChange={(e) => setF({ ...f, key_id: e.target.value.trim() })} placeholder="rzp_live_…" /></div>
          <div className="field"><label>Key secret {q.data?.has_secret && <span className="faint">(saved)</span>}</label><input className="input mono" type="password" value={f.key_secret} onChange={(e) => setF({ ...f, key_secret: e.target.value })} placeholder={q.data?.has_secret ? '•••••••• (leave blank to keep)' : ''} /></div>
          <div className="field"><label>Webhook secret {q.data?.has_webhook_secret && <span className="faint">(saved)</span>}</label><input className="input mono" type="password" value={f.webhook_secret} onChange={(e) => setF({ ...f, webhook_secret: e.target.value })} placeholder={q.data?.has_webhook_secret ? '•••••••• (leave blank to keep)' : ''} /></div>
        </div>
        <div className="callout small">In the Razorpay dashboard → Settings → Webhooks, add <span className="mono">{hook}</span> with the event <b>payment_link.paid</b> and the same webhook secret. Keys are under Settings → API keys.</div>
      </div>
    </div>
  );
}

export function IntegrationsSettings() {
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ['integrations', 'keys'], queryFn: () => api<{ rows: { id: number; name: string; prefix: string; scope: string; last_used_at: string | null; revoked_at: string | null; user_name: string }[] }>('/integrations/api-keys') });
  const hooks = useQuery({ queryKey: ['integrations', 'hooks'], queryFn: () => api<{ events: string[]; rows: { id: number; url: string; events: string[]; active: number; failed: number; last_delivered: string | null }[] }>('/integrations/webhooks') });
  const [keyName, setKeyName] = useState('');
  const [scope, setScope] = useState('read');
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const inv = () => qc.invalidateQueries({ queryKey: ['integrations'] });
  const mkKey = useMutation({ mutationFn: () => api<{ key: string }>('/integrations/api-keys', { method: 'POST', body: { name: keyName, scope } }), onSuccess: (r) => { setSecret({ label: 'API key', value: r.key }); setKeyName(''); inv(); }, onError: (e: Error) => toast.error(e.message) });
  const revoke = useMutation({ mutationFn: (id: number) => api(`/integrations/api-keys/${id}`, { method: 'DELETE' }), onSuccess: inv });
  const mkHook = useMutation({ mutationFn: () => api<{ secret: string }>('/integrations/webhooks', { method: 'POST', body: { url, events } }), onSuccess: (r) => { setSecret({ label: 'Webhook signing secret', value: r.secret }); setUrl(''); setEvents([]); inv(); }, onError: (e: Error) => toast.error(e.message) });
  const test = useMutation({ mutationFn: (id: number) => api<{ status: string; response_code: number | null; error: string | null }>(`/integrations/webhooks/${id}/test`, { method: 'POST', body: {} }), onSuccess: (r) => (r.status === 'sent' ? toast.success(`Delivered (HTTP ${r.response_code})`) : toast.error(`Failed: ${r.error}`)) });
  const delHook = useMutation({ mutationFn: (id: number) => api(`/integrations/webhooks/${id}`, { method: 'DELETE' }), onSuccess: inv });
  const toggleHook = useMutation({ mutationFn: (h: { id: number; active: number }) => api(`/integrations/webhooks/${h.id}`, { method: 'PATCH', body: { active: !h.active } }), onSuccess: inv });
  return (
    <div className="panel">
      <div className="panel-head"><h2>Integrations: API keys &amp; webhooks</h2><div className="spacer" /><a className="btn sm" href="/api/docs" target="_blank" rel="noopener">API documentation</a></div>
      <div className="panel-body stack">
        <div className="stack-sm">
          <h3>API keys</h3>
          <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (keyName.trim()) mkKey.mutate(); }}>
            <input className="input" style={{ flex: 1, minWidth: 180 }} placeholder="Used by (e.g. Website enquiry form, Zapier)" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
            <select className="input" style={{ width: 'auto' }} value={scope} onChange={(e) => setScope(e.target.value)}><option value="read">Read only</option><option value="write">Read &amp; write</option></select>
            <button type="submit" className="btn sm primary" disabled={!keyName.trim()}><Plus size={14} /> Create key</button>
          </form>
          {!!keys.data?.rows.length && (
            <table className="t dense"><tbody>{keys.data.rows.map((k) => (
              <tr key={k.id} style={k.revoked_at ? { opacity: 0.5 } : undefined}>
                <td>{k.name}<div className="cell-sub mono">{k.prefix}… · acts as {k.user_name}</div></td>
                <td>{k.scope === 'write' ? 'Read & write' : 'Read only'}</td>
                <td className="small">{k.revoked_at ? `Revoked ${fmtDate(k.revoked_at)}` : k.last_used_at ? `Used ${fmtDateTime(k.last_used_at)}` : 'Never used'}</td>
                <td className="num">{!k.revoked_at && <button type="button" className="btn ghost sm" onClick={() => revoke.mutate(k.id)}>Revoke</button>}</td>
              </tr>
            ))}</tbody></table>
          )}
        </div>
        <div className="stack-sm">
          <h3>Webhooks</h3>
          <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); if (url) mkHook.mutate(); }}>
            <div className="row"><input className="input" type="url" placeholder="https://hooks.zapier.com/…" value={url} onChange={(e) => setUrl(e.target.value)} />
              <button type="submit" className="btn sm primary" disabled={!url}><Plus size={14} /> Add endpoint</button></div>
            <div className="row wrap small">
              <span className="muted">Events (none ticked = all):</span>
              {(hooks.data?.events || []).map((ev) => (
                <label key={ev} className="check" style={{ minHeight: 24 }}><input type="checkbox" checked={events.includes(ev)} onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))} /> <span className="mono">{ev}</span></label>
              ))}
            </div>
          </form>
          {!!hooks.data?.rows.length && (
            <table className="t dense"><tbody>{hooks.data.rows.map((h) => (
              <tr key={h.id} style={h.active ? undefined : { opacity: 0.55 }}>
                <td><div className="cell-clip mono small">{h.url}</div><div className="cell-sub">{h.events.length ? h.events.join(', ') : 'All events'}</div></td>
                <td className="small">{h.failed ? <span style={{ color: 'var(--bad)' }}>{h.failed} failed</span> : h.last_delivered ? `Last ${fmtDateTime(h.last_delivered)}` : 'No deliveries'}</td>
                <td className="num nowrap">
                  <button type="button" className="btn ghost sm" onClick={() => test.mutate(h.id)}>Send test</button>
                  <button type="button" className="btn ghost sm" onClick={() => toggleHook.mutate(h)}>{h.active ? 'Pause' : 'Resume'}</button>
                  <button type="button" className="btn ghost sm icon" aria-label="Delete endpoint" onClick={() => delHook.mutate(h.id)}><Trash2 size={13} /></button>
                </td>
              </tr>
            ))}</tbody></table>
          )}
        </div>
      </div>
      <Modal open={!!secret} onClose={() => setSecret(null)} title={secret?.label ?? ''} footer={<button type="button" className="btn primary" onClick={() => setSecret(null)}>I have copied it</button>}>
        <div className="stack-sm">
          <p className="small">Copy this now. For security it is stored only as a hash and will not be shown again.</p>
          <div className="row"><input className="input mono small" readOnly value={secret?.value ?? ''} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn sm" onClick={() => { navigator.clipboard?.writeText(secret?.value ?? ''); toast.success('Copied'); }}><Copy size={14} /> Copy</button></div>
        </div>
      </Modal>
    </div>
  );
}
