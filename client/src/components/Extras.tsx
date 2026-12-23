// Custom fields card, calendar feed dialog, client-portal access panel and retainer plans.
import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Copy, Pencil, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime } from '../lib/format';
import { inr, useBillingMeta } from '../lib/billing';
import type { ClientListRow } from '../lib/types';
import { EmptyState, LoadingTable, Modal, StatusPill } from './ui';

// ---------------------------------------------------------------- custom fields
export interface CustomFieldDef { id: number; entity: 'client' | 'lead'; key: string; label: string; type: 'text' | 'number' | 'date' | 'select' | 'checkbox'; options: string[]; required: number; active: number; sort: number }

export function CustomFieldsCard({ entity, id, compact }: { entity: 'client' | 'lead'; id: number; compact?: boolean }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['custom-values', entity, id],
    queryFn: () => api<{ fields: CustomFieldDef[]; values: Record<string, string | null> }>(`/custom-values/${entity}/${id}`),
  });
  if (!q.data?.fields.length) return null;
  const { fields, values } = q.data;
  return (
    <div className={compact ? 'stack-sm' : 'panel'}>
      <div className={compact ? 'row' : 'panel-head'}>
        {compact ? <h3>Additional details</h3> : <h2>Additional details</h2>}
        <div className="spacer" />
        {can('edit') && (
          <button type="button" className="btn ghost sm" onClick={() => setOpen(true)}>
            <Pencil size={13} strokeWidth={1.5} /> Edit
          </button>
        )}
      </div>
      <dl className={compact ? 'dl' : 'dl panel-body'}>
        {fields.map((f) => (
          <div key={f.key}>
            <dt>{f.label}</dt>
            <dd>{values[f.key] == null ? <span className="faint">—</span> : f.type === 'date' ? fmtDate(values[f.key]) : values[f.key]}</dd>
          </div>
        ))}
      </dl>
      <CustomValuesModal open={open} onClose={() => setOpen(false)} entity={entity} id={id} fields={fields} values={values} />
    </div>
  );
}

function CustomValuesModal({ open, onClose, entity, id, fields, values }: { open: boolean; onClose: () => void; entity: string; id: number; fields: CustomFieldDef[]; values: Record<string, string | null> }) {
  const qc = useQueryClient();
  const [v, setV] = useState<Record<string, string>>({});
  useEffect(() => { if (open) setV(Object.fromEntries(fields.map((f) => [f.key, values[f.key] ?? '']))); }, [open, fields, values]);
  const save = useMutation({
    mutationFn: () => api(`/custom-values/${entity}/${id}`, { method: 'PUT', body: { values: v } }),
    onSuccess: () => { toast.success('Saved'); qc.invalidateQueries({ queryKey: ['custom-values', entity, id] }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Modal open={open} onClose={onClose} title="Additional details"
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button></>}>
      <div className="grid g2">
        {fields.map((f) => (
          <div className="field" key={f.key}>
            <label className={f.required ? 'req' : ''}>{f.label}</label>
            {f.type === 'select' ? (
              <select className="input" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>
                <option value="">—</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : f.type === 'checkbox' ? (
              <label className="check"><input type="checkbox" checked={v[f.key] === 'Yes'} onChange={(e) => setV({ ...v, [f.key]: e.target.checked ? 'Yes' : 'No' })} /> <span>Yes</span></label>
            ) : (
              <input className="input" type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** Settings: define custom fields for clients and leads. */
export function CustomFieldsSettings() {
  const qc = useQueryClient();
  const [entity, setEntity] = useState<'client' | 'lead'>('client');
  const [label, setLabel] = useState('');
  const [type, setType] = useState<CustomFieldDef['type']>('text');
  const [options, setOptions] = useState('');
  const [required, setRequired] = useState(false);
  const q = useQuery({ queryKey: ['custom-fields', entity, 'all'], queryFn: () => api<{ rows: CustomFieldDef[] }>(`/custom-fields?entity=${entity}&all=1`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['custom-fields'] }); qc.invalidateQueries({ queryKey: ['custom-values'] }); };
  const add = useMutation({
    mutationFn: () => api('/custom-fields', { method: 'POST', body: { entity, label, type, required, options: options.split(',').map((x) => x.trim()).filter(Boolean) } }),
    onSuccess: () => { setLabel(''); setOptions(''); setRequired(false); toast.success('Field added'); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api(`/custom-fields/${id}`, { method: 'PATCH', body }),
    onSuccess: refresh,
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Custom fields</h2>
        <div className="spacer" />
        <div className="seg">
          <button type="button" aria-pressed={entity === 'client'} onClick={() => setEntity('client')}>Clients</button>
          <button type="button" aria-pressed={entity === 'lead'} onClick={() => setEntity('lead')}>Leads</button>
        </div>
      </div>
      <div className="panel-body stack-sm">
        <form className="grid g4" onSubmit={(e) => { e.preventDefault(); if (label.trim()) add.mutate(); }}>
          <div className="field"><label>Label</label><input className="input" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Industry" /></div>
          <div className="field">
            <label>Type</label>
            <select className="input" value={type} onChange={(e) => setType(e.target.value as any)}>
              <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="select">Dropdown</option><option value="checkbox">Yes / No</option>
            </select>
          </div>
          <div className="field">
            <label>Options {type === 'select' ? '(comma separated)' : ''}</label>
            <input className="input" disabled={type !== 'select'} value={options} onChange={(e) => setOptions(e.target.value)} />
          </div>
          <div className="field">
            <label>&nbsp;</label>
            <div className="row">
              <label className="check"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> <span>Required</span></label>
              <div className="spacer" />
              <button type="submit" className="btn sm primary" disabled={!label.trim() || add.isPending}><Plus size={14} /> Add</button>
            </div>
          </div>
        </form>
        {!q.data?.rows.length ? (
          <div className="small muted">No custom fields for {entity === 'client' ? 'clients' : 'leads'} yet. They appear on the {entity} record under “Additional details” and in the client export.</div>
        ) : (
          <table className="t dense">
            <thead><tr><th>Label</th><th>Type</th><th>Options</th><th>Required</th><th>Active</th></tr></thead>
            <tbody>
              {q.data.rows.map((f) => (
                <tr key={f.id}>
                  <td>{f.label}<div className="cell-sub mono">{f.key}</div></td>
                  <td>{f.type}</td>
                  <td className="small">{f.options.join(', ') || '—'}</td>
                  <td><input type="checkbox" checked={!!f.required} onChange={(e) => patch.mutate({ id: f.id, body: { required: e.target.checked } })} aria-label="Required" /></td>
                  <td><input type="checkbox" checked={!!f.active} onChange={(e) => patch.mutate({ id: f.id, body: { active: e.target.checked } })} aria-label="Active" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- calendar feed
export function CalendarFeedModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const st = useQuery({ queryKey: ['auth', 'calendar'], queryFn: () => api<{ enabled: boolean }>('/auth/calendar'), enabled: open });
  useEffect(() => { if (!open) setUrl(''); }, [open]);
  const gen = useMutation({
    mutationFn: () => api<{ url: string }>('/auth/calendar', { method: 'POST', body: {} }),
    onSuccess: (r) => { setUrl(r.url); qc.invalidateQueries({ queryKey: ['auth', 'calendar'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const off = useMutation({
    mutationFn: () => api('/auth/calendar', { method: 'DELETE' }),
    onSuccess: () => { setUrl(''); toast.success('Calendar link turned off'); qc.invalidateQueries({ queryKey: ['auth', 'calendar'] }); },
  });
  return (
    <Modal open={open} onClose={onClose} title="Calendar sync"
      footer={<>
        {st.data?.enabled && <button type="button" className="btn danger" onClick={() => off.mutate()}>Turn off</button>}
        <div className="spacer" />
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="button" className="btn primary" disabled={gen.isPending} onClick={() => gen.mutate()}>
          <RefreshCw size={14} strokeWidth={1.5} /> {st.data?.enabled ? 'New link' : 'Create link'}
        </button>
      </>}>
      <div className="stack-sm">
        <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
          <CalendarDays size={20} strokeWidth={1.5} className="muted" />
          <p className="small">
            Subscribe to your task due dates and the DSC expiries of clients you own in Google Calendar, Outlook or Apple Calendar.
            The calendar refreshes automatically (Google updates subscribed calendars every few hours).
          </p>
        </div>
        {url ? (
          <>
            <div className="row">
              <input className="input mono small" readOnly value={url} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn sm" onClick={() => { navigator.clipboard?.writeText(url); toast.success('Copied'); }}><Copy size={14} /> Copy</button>
            </div>
            <ul className="small muted" style={{ paddingLeft: 18, margin: 0 }}>
              <li><b>Google Calendar:</b> Other calendars → + → From URL → paste.</li>
              <li><b>Outlook:</b> Add calendar → Subscribe from web → paste.</li>
              <li><b>Apple Calendar:</b> File → New Calendar Subscription → paste.</li>
            </ul>
            <div className="callout small">Keep this link private: anyone with it can see your task list. Creating a new link turns off the old one.</div>
          </>
        ) : st.data?.enabled ? (
          <div className="callout small">Your calendar link is on. For security it is shown only once; create a new link if you need it again.</div>
        ) : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- client portal access (staff side)
interface PortalUserRow { id: number; name: string; email: string; active: number; activated: number; last_login_at: string | null; invite_expires: string | null }
export function PortalAccessCard({ clientId, defaultName, defaultEmail }: { clientId: number; defaultName?: string | null; defaultEmail?: string | null }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [link, setLink] = useState('');
  const q = useQuery({ queryKey: ['client', String(clientId), 'portal-users'], queryFn: () => api<{ rows: PortalUserRow[] }>(`/clients/${clientId}/portal-users`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['client', String(clientId), 'portal-users'] });
  const invite = useMutation({
    mutationFn: () => api<{ link: string; email: { status: string } | null }>(`/clients/${clientId}/portal-users`, { method: 'POST', body: { name, email } }),
    onSuccess: (r) => { setLink(r.link); toast.success(r.email?.status === 'sent' ? 'Invitation emailed' : 'Invitation created'); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const resend = useMutation({
    mutationFn: (id: number) => api<{ link: string }>(`/portal-users/${id}/invite`, { method: 'POST', body: {} }),
    onSuccess: (r) => { setLink(r.link); setOpen(true); toast.success('New invitation created'); refresh(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const toggle = useMutation({
    mutationFn: (u: PortalUserRow) => api(`/portal-users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }),
    onSuccess: refresh,
  });
  const rows = q.data?.rows || [];
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Client portal access</h2>
        <div className="spacer" />
        {can('edit') && (
          <button type="button" className="btn sm" onClick={() => { setName(defaultName || ''); setEmail(defaultEmail || ''); setLink(''); setOpen(true); }}>
            <Plus size={14} /> Invite
          </button>
        )}
      </div>
      {!rows.length ? (
        <div className="panel-body small muted">No portal logins. Invite the client’s contact to let them see filing status, download invoices and documents, and upload documents.</div>
      ) : (
        <table className="t dense">
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td><div className="cell-title">{u.name}</div><div className="cell-sub">{u.email}</div></td>
                <td>
                  <StatusPill value={!u.active ? 'Deactivated' : u.activated ? 'Active' : 'Invited'} tone={!u.active ? 'neutral' : u.activated ? 'good' : 'warn'} />
                  {u.last_login_at && <div className="cell-sub">Last sign-in {fmtDateTime(u.last_login_at)}</div>}
                </td>
                <td className="num nowrap">
                  {can('edit') && u.active && !u.activated ? <button type="button" className="btn ghost sm" onClick={() => resend.mutate(u.id)}>New link</button> : null}
                  {can('edit') && <button type="button" className="btn ghost sm" onClick={() => toggle.mutate(u)}>{u.active ? 'Deactivate' : 'Reactivate'}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Invite to client portal"
        footer={link ? <button type="button" className="btn primary" onClick={() => setOpen(false)}>Done</button> : <>
          <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className="btn primary" disabled={!name.trim() || !email.trim() || invite.isPending} onClick={() => invite.mutate()}>Send invitation</button>
        </>}>
        {link ? (
          <div className="stack-sm">
            <p className="small">The invitation email has been sent (or logged, in simulate mode). You can also share this link directly; it is valid for 7 days and works once.</p>
            <div className="row">
              <input className="input mono small" readOnly value={link} onFocus={(e) => e.target.select()} />
              <button type="button" className="btn sm" onClick={() => { navigator.clipboard?.writeText(link); toast.success('Copied'); }}><Copy size={14} /> Copy</button>
            </div>
          </div>
        ) : (
          <div className="stack-sm">
            <div className="field"><label className="req">Name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label className="req">Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <p className="small muted">They will see this client’s open work, completed filings, GST return status, invoices and shared documents. They cannot see portal logins, notes or other clients.</p>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------- retainer plans
export interface PlanRow { id: number; client_id: number; client_name: string; lead_code: string; description: string; sac: string | null; amount: number; gst_rate: number;
  frequency: string; next_date: string; end_date: string | null; auto_email: number; active: number; last_invoice_no: string | null; last_error: string | null }
const FREQ_LABEL: Record<string, string> = { monthly: 'Monthly', quarterly: 'Quarterly', 'half-yearly': 'Half-yearly', yearly: 'Yearly' };

export function RetainerPlans({ clientId }: { clientId?: number }) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState<PlanRow | 'new' | null>(null);
  const q = useQuery({ queryKey: ['billing', 'plans', clientId ?? 'all'], queryFn: () => api<{ rows: PlanRow[] }>(`/billing/plans${qs({ client_id: clientId })}`) });
  const runNow = useMutation({
    mutationFn: () => api<{ created: unknown[]; errors: { error: string }[] }>('/billing/plans/run', { method: 'POST', body: {} }),
    onSuccess: (r) => {
      toast.success(r.created.length ? `${r.created.length} retainer invoice${r.created.length === 1 ? '' : 's'} raised` : 'No retainer invoices due today');
      if (r.errors.length) toast.error(r.errors[0].error);
      qc.invalidateQueries({ queryKey: ['billing'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = q.data?.rows || [];
  return (
    <div>
      <div className="filters">
        <span className="small muted">Retainer invoices are raised automatically each morning on the next invoice date. Missed periods are caught up.</span>
        <div className="spacer" />
        {!clientId && <button type="button" className="btn sm" disabled={runNow.isPending} onClick={() => runNow.mutate()}><RefreshCw size={14} /> Raise due invoices now</button>}
        <button type="button" className="btn sm primary" onClick={() => setEdit('new')}><Plus size={14} /> New retainer</button>
      </div>
      {q.isLoading ? <LoadingTable cols={6} rows={4} /> : !rows.length ? (
        <EmptyState title="No retainers" desc="Set up monthly, quarterly or yearly billing for clients on a fixed fee." />
      ) : (
        <div className="table-wrap">
          <table className="t">
            <thead><tr>{!clientId && <th>Client</th>}<th>Covers</th><th>Every</th><th className="num">Amount</th><th>Next invoice</th><th>Last invoice</th><th /></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} style={p.active ? undefined : { opacity: 0.55 }}>
                  {!clientId && <td><div className="cell-title">{p.client_name}</div><div className="cell-sub mono">{p.lead_code}</div></td>}
                  <td><div className="cell-clip">{p.description}</div>{p.last_error && <div className="cell-sub" style={{ color: 'var(--bad)' }}>{p.last_error}</div>}</td>
                  <td>{FREQ_LABEL[p.frequency]}{p.auto_email ? <div className="cell-sub">Auto-emailed</div> : null}</td>
                  <td className="num">{inr(p.amount)}<div className="cell-sub">+ {p.gst_rate}% GST</div></td>
                  <td className="nowrap">{p.active ? fmtDate(p.next_date) : 'Stopped'}{p.end_date && <div className="cell-sub">until {fmtDate(p.end_date)}</div>}</td>
                  <td className="mono small">{p.last_invoice_no || '—'}</td>
                  <td className="num"><button type="button" className="btn ghost sm" onClick={() => setEdit(p)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PlanModal plan={edit} clientId={clientId} onClose={() => setEdit(null)} />
    </div>
  );
}

function PlanModal({ plan, clientId, onClose }: { plan: PlanRow | 'new' | null; clientId?: number; onClose: () => void }) {
  const qc = useQueryClient();
  const { meta } = useAuth();
  const bm = useBillingMeta(!!plan);
  const isNew = plan === 'new';
  const [f, setF] = useState<Record<string, any>>({});
  const clientsQ = useQuery({ queryKey: ['clients', 'picker'], queryFn: () => api<{ rows: ClientListRow[] }>('/clients'), enabled: !!plan && !clientId && isNew });
  useEffect(() => {
    if (!plan) return;
    const firstNext = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    setF(plan === 'new'
      ? { client_id: clientId ?? '', description: 'Monthly accounting & compliance retainer', amount: '', frequency: 'monthly', next_date: firstNext, end_date: '',
          gst_rate: bm.data?.settings.default_gst_rate ?? 18, sac: bm.data?.settings.default_sac ?? '998222', auto_email: true, active: true }
      : { ...plan, end_date: plan.end_date ?? '', auto_email: !!plan.auto_email, active: !!plan.active });
  }, [plan, clientId, bm.data]);
  const save = useMutation({
    mutationFn: () => isNew ? api('/billing/plans', { method: 'POST', body: f }) : api(`/billing/plans/${(plan as PlanRow).id}`, { method: 'PATCH', body: f }),
    onSuccess: () => { toast.success('Retainer saved'); qc.invalidateQueries({ queryKey: ['billing', 'plans'] }); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  return (
    <Modal open={!!plan} onClose={onClose} title={isNew ? 'New retainer' : 'Edit retainer'}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button></>}>
      <div className="stack-sm">
        {isNew && !clientId && (
          <div className="field">
            <label className="req">Client</label>
            <select className="input" value={f.client_id ?? ''} onChange={(e) => set('client_id', e.target.value)}>
              <option value="">Select client…</option>
              {(clientsQ.data?.rows || []).map((c) => <option key={c.id} value={c.id}>{c.name} · {c.lead_code}</option>)}
            </select>
          </div>
        )}
        <div className="field"><label className="req">What it covers (invoice line)</label><input className="input" maxLength={200} value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} /><span className="hint">The period is added automatically, e.g. “– Jan 2027”.</span></div>
        <div className="grid g3">
          <div className="field"><label className="req">Amount per period (₹, before GST)</label><input className="input num" type="number" min={0} value={f.amount ?? ''} onChange={(e) => set('amount', e.target.value)} /></div>
          <div className="field">
            <label className="req">Every</label>
            <select className="input" value={f.frequency} onChange={(e) => set('frequency', e.target.value)}>
              {Object.entries(FREQ_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="field">
            <label>GST</label>
            <select className="input" value={f.gst_rate} onChange={(e) => set('gst_rate', Number(e.target.value))}>
              {(bm.data?.gstRates || [0, 5, 12, 18, 28]).map((r) => <option key={r} value={r}>{r}%</option>)}
            </select>
          </div>
        </div>
        <div className="grid g3">
          <div className="field"><label className="req">Next invoice date</label><input className="input" type="date" value={f.next_date ?? ''} onChange={(e) => set('next_date', e.target.value)} /></div>
          <div className="field"><label>End date (optional)</label><input className="input" type="date" min={f.next_date} value={f.end_date ?? ''} onChange={(e) => set('end_date', e.target.value)} /></div>
          <div className="field"><label>SAC</label><input className="input mono" maxLength={8} value={f.sac ?? ''} onChange={(e) => set('sac', e.target.value.replace(/\D/g, ''))} /></div>
        </div>
        <label className="check"><input type="checkbox" checked={!!f.auto_email} onChange={(e) => set('auto_email', e.target.checked)} /> <span>Email each invoice (with PDF) to the client’s point of contact automatically</span></label>
        {!isNew && <label className="check"><input type="checkbox" checked={!!f.active} onChange={(e) => set('active', e.target.checked)} /> <span>Active</span></label>}
        {meta?.messaging?.mode === 'simulate' && f.auto_email && <div className="callout small">Messaging is in simulate mode, so emails are logged but not sent.</div>}
      </div>
    </Modal>
  );
}
