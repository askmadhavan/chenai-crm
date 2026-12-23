import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Copy, Edit2, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtMonth, isOverdue } from '../lib/format';
import type {
  ClientGroupRecord,
  ComplianceCell,
  DirectorRecord,
  FollowupEntry,
  GstCell,
  HistoryEntry,
  MaskedCred,
  ReminderRecord,
  TaskRecord,
} from '../lib/types';
import { ClientBillingPanel, ClientDocumentsPanel, ClientTimelinePanel } from '../components/ClientPanels';
import { CustomFieldsCard, PortalAccessCard } from '../components/Extras';
import { AutoMark, CopyCode, EmptyState, ErrorBox, LoadingTable, Modal, StaffAvatar, StatusPill } from '../components/ui';
import { ClientFormModal } from './ClientsPage';
import { TaskFormModal } from '../components/TaskFormModal';
import { TaskDrawer } from '../components/TaskDrawer';
import { SendReminderModal, type SendReminderTarget } from '../components/SendReminderModal';

interface ClientProfileResponse {
  client: any & {
    it_login: MaskedCred | null;
    gst_login: MaskedCred | null;
    entity_age: string | null;
    stage: string;
  };
  tiles: {
    open: number;
    overdue: number;
    completed: number;
    outstanding_count: number;
    outstanding_amount: number;
    advance_received: number;
    outstanding_unpriced?: number;
    unbilled_count?: number;
    next_due: { date: string; what: string; overdue?: boolean } | null;
  };
  tasks: TaskRecord[];
  history: HistoryEntry[];
  directors: DirectorRecord[];
  groups: ClientGroupRecord[];
  groupOf: { relation: string; id: number; name: string; lead_code: string }[];
  siblings: { id: number; name: string; entity_type: string; lead_code: string }[];
  services: { service: string; count: number; last: string }[];
  gst: {
    fy: string;
    months: string[];
    types: string[];
    rows: { period: string; return_type: string; nature: string | null; status: string; source: string }[];
  };
  compliance: {
    fy: string;
    row: Record<string, ComplianceCell>;
    overall: string | null;
    items: { key: string; label: string }[];
  };
  reminders: ReminderRecord[];
  followups: FollowupEntry[];
  registration: any | null;
  kyc: KycRecord | null;
  permissions: { view_sensitive: boolean; edit_sensitive: boolean };
}

interface KycItem {
  director_id: number;
  party: string;
  doc_type: string;
  status: string;
  received_date: string | null;
  note: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
}
interface KycRecord {
  items: KycItem[];
  status: string;
  started: boolean;
}
const KYC_DOC_STATUSES = ['Pending', 'Received', 'Verified', 'Not applicable'];

export function ClientProfilePage() {
  const { id } = useParams();
  const { meta, can } = useAuth();
  const qc = useQueryClient();

  const [fy, setFy] = useState('');
  const [cfy, setCfy] = useState('');
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<'tasks' | 'timeline' | 'billing' | 'documents' | 'compliance' | 'kyc' | 'followups' | 'reminders' | 'activity'>(
    () => (searchParams.get('tab') as any) || 'tasks',
  );

  // task history filters
  const [tStatus, setTStatus] = useState('');
  const [tAssignee, setTAssignee] = useState('');
  const [tNature, setTNature] = useState('');
  const [tYear, setTYear] = useState('');

  const [editOpen, setEditOpen] = useState(false);
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
  const [remTarget, setRemTarget] = useState<SendReminderTarget | null>(null);
  const [credModal, setCredModal] = useState<{ field: 'it' | 'gst'; label: string } | null>(null);
  const [dirModal, setDirModal] = useState<DirectorRecord | 'new' | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [gstTypesOpen, setGstTypesOpen] = useState(false);
  const [followupNote, setFollowupNote] = useState('');

  // revealed credentials state (cleared on unmount/client change)
  const [revealed, setRevealed] = useState<Record<string, { username?: string; password?: string; notes?: string }>>({});
  useEffect(() => {
    setRevealed({});
  }, [id]);

  const q = useQuery({
    queryKey: ['client', id, { fy, cfy }],
    queryFn: () => api<ClientProfileResponse>(`/clients/${id}${qs({ fy, cfy })}`),
    enabled: !!id,
  });

  const revealMut = useMutation({
    mutationFn: (field: string) =>
      api<{ credential: { username?: string; password?: string; notes?: string } | null }>(
        `/clients/${id}/credentials/reveal`,
        { method: 'POST', body: { field } },
      ),
    onSuccess: (res, field) => {
      if (!res.credential) {
        toast.info('No credentials saved for this portal yet');
        return;
      }
      setRevealed((prev) => ({ ...prev, [field]: res.credential! }));
      toast.info('Portal login revealed (view recorded in audit log)');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const followupMut = useMutation({
    mutationFn: () => api(`/clients/${id}/followups`, { method: 'POST', body: { note: followupNote } }),
    onSuccess: () => {
      setFollowupNote('');
      toast.success('Follow-up logged');
      qc.invalidateQueries({ queryKey: ['client', id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delDirMut = useMutation({
    mutationFn: (did: number) => api(`/clients/${id}/directors/${did}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Director removed');
      qc.invalidateQueries({ queryKey: ['client', id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delGroupMut = useMutation({
    mutationFn: (gid: number) => api(`/clients/${id}/groups/${gid}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Group link removed');
      qc.invalidateQueries({ queryKey: ['client', id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isLoading) {
    return (
      <div className="page">
        <LoadingTable cols={4} rows={8} />
      </div>
    );
  }
  if (q.error || !q.data) {
    return (
      <div className="page">
        <ErrorBox error={q.error || 'Client not found'} onRetry={() => q.refetch()} />
      </div>
    );
  }

  const d = q.data;
  const c = d.client;
  const activeFy = d.gst.fy;
  const activeCfy = d.compliance.fy;

  const filteredTasks = d.tasks.filter((t) => {
    if (tStatus && t.status !== tStatus) return false;
    if (tAssignee && String(t.assignee_id) !== tAssignee) return false;
    if (tNature && t.nature_of_work !== tNature) return false;
    if (tYear && !t.created_at.startsWith(tYear) && t.period_fy !== tYear) return false;
    return true;
  });

  const gstMap = new Map<string, GstCell>();
  for (const r of d.gst.rows) gstMap.set(`${r.period}|${r.return_type}`, { status: r.status, nature: r.nature as any, source: r.source });
  const gstTypes = d.gst.types.length ? d.gst.types : c.gst_registered ? ['GSTR-1', 'GSTR-3B'] : [];

  const renderCred = (field: 'it' | 'gst', label: string, masked: MaskedCred | null) => {
    const rev = revealed[field];
    return (
      <div className="row wrap" style={{ gap: 10 }}>
        <span className="small muted" style={{ minWidth: 82 }}>{label}:</span>
        {rev ? (
          <div className="cred">
            <span>{rev.username || '—'}</span>
            <span>/</span>
            <span>{rev.password || '—'}</span>
            <button
              type="button"
              className="btn ghost sm icon"
              title="Copy password"
              onClick={() => {
                navigator.clipboard?.writeText(rev.password || '');
                toast.success('Copied');
              }}
            >
              <Copy size={13} />
            </button>
            <button
              type="button"
              className="btn ghost sm icon"
              title="Hide"
              onClick={() => setRevealed((p) => { const n = { ...p }; delete n[field]; return n; })}
            >
              <EyeOff size={13} />
            </button>
          </div>
        ) : masked?.set ? (
          <div className="cred">
            <span>{masked.username}</span>
            <span>/</span>
            <span>{masked.password}</span>
            {d.permissions.view_sensitive && (
              <button
                type="button"
                className="btn sm"
                disabled={revealMut.isPending}
                onClick={() => revealMut.mutate(field)}
              >
                <Eye size={13} />
                <span>Reveal</span>
              </button>
            )}
          </div>
        ) : (
          <span className="faint small">Not saved</span>
        )}
        {d.permissions.edit_sensitive && (
          <button type="button" className="btn ghost sm" onClick={() => setCredModal({ field, label })}>
            <Edit2 size={12} />
            <span>{masked?.set ? 'Update' : 'Set'}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="page stack">
      {/* Header matching 7.5 */}
      <div className="page-head">
        <div>
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link to="/clients">Clients</Link>
            <span className="sep">/</span>
            <span>{c.name}</span>
          </nav>
          <div className="row wrap" style={{ gap: 10 }}>
            <h1>{c.name}</h1>
            <CopyCode value={c.lead_code} strong />
            <StatusPill value={c.status} />
            <span className="pill">{c.entity_type}</span>
            {c.entity_age && <span className="pill">{c.entity_age}</span>}
            <StatusPill value={c.stage} auto />
          </div>
          {c.status === 'Left' && c.left_reason && (
            <div className="small" style={{ color: 'var(--bad)', marginTop: 6 }}>
              Client left{c.left_date ? ` (${fmtDate(c.left_date)})` : ''}: {c.left_reason}
            </div>
          )}
        </div>

        <div className="page-actions">
          <select className="input mono" style={{ width: 'auto' }} value={fy || activeFy} onChange={(e) => setFy(e.target.value)}>
            {(meta?.fyList || [activeFy]).map((f) => (
              <option key={f} value={f}>
                FY {f}
              </option>
            ))}
          </select>
          {can('send_reminders') && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                setRemTarget({
                  clientId: c.id,
                  clientName: c.name,
                  leadCode: c.lead_code,
                })
              }
            >
              <Bell size={14} strokeWidth={1.5} />
              <span>Send reminder</span>
            </button>
          )}
          {can('edit') && (
            <button type="button" className="btn" onClick={() => setEditOpen(true)}>
              <Edit2 size={14} strokeWidth={1.5} />
              <span>Edit master</span>
            </button>
          )}
          {can('create') && (
            <button type="button" className="btn primary" onClick={() => setNewTaskOpen(true)}>
              <Plus size={15} strokeWidth={1.5} />
              <span>New task</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary tiles (7.5 page 9) */}
      <div className="kpis">
        <div className="kpi">
          <div className="v">
            {d.tiles.open} <span className="small muted">/ {d.tiles.completed} done</span>
          </div>
          <div className="k">Open / completed tasks (FY {activeFy})</div>
        </div>
        <div className={`kpi${d.tiles.overdue ? ' alert' : ''}`}>
          <div className="v">{d.tiles.overdue}</div>
          <div className="k">Overdue tasks</div>
        </div>
        <button type="button" className="kpi" style={{ textAlign: 'left' }} disabled={!can('billing')} onClick={() => setTab('billing')}>
          <div className="v">{fmtMoney(d.tiles.outstanding_amount)}</div>
          <div className="k">
            Outstanding invoices ({d.tiles.outstanding_count})
            {d.tiles.outstanding_unpriced ? (
              <span className="faint"> · {d.tiles.outstanding_unpriced} without an amount</span>
            ) : null}
            {d.tiles.unbilled_count ? <span className="faint"> · {d.tiles.unbilled_count} completed not billed</span> : null}
          </div>
        </button>
        <div className="kpi">
          <div className="v">{fmtMoney(d.tiles.advance_received)}</div>
          <div className="k">Advance received</div>
        </div>
        <div className={`kpi ${d.tiles.next_due?.overdue ? 'alert' : 'auto'}`}>
          <div className="v" style={{ fontSize: 18 }}>
            {d.tiles.next_due ? fmtDate(d.tiles.next_due.date) : '—'}
          </div>
          <div className="k">
            {d.tiles.next_due
              ? `${d.tiles.next_due.overdue ? 'Overdue' : 'Next due'}: ${d.tiles.next_due.what}`
              : 'Next statutory due date'}
          </div>
        </div>
      </div>

      {/* Master details grid (7.5 page 8) */}
      <div className="panel">
        <div className="panel-head">
          <h2>Client master & automated status</h2>
          <div className="spacer" />
          <AutoMark label="INC-20A, Auditor, Services derived from tasks" />
        </div>
        <div className="panel-body stack-sm">
          <dl className="dl">
            <div>
              <dt>PAN / CIN / Incorporation</dt>
              <dd>
                <div><CopyCode value={c.pan} /></div>
                {c.cin && <div><CopyCode value={c.cin} /></div>}
                {c.incorporation_date && <div className="small muted">Inc. {fmtDate(c.incorporation_date)}</div>}
              </dd>
            </div>
            <div>
              <dt>GST registration</dt>
              <dd>
                {c.gst_registered ? (
                  <>
                    <div><CopyCode value={c.gstin} /></div>
                    <div className="small muted">
                      Since {fmtDate(c.gst_reg_date)} · {c.gst_scheme || 'Monthly'}
                    </div>
                  </>
                ) : (
                  <span className="muted">No</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Nature of activity</dt>
              <dd>{c.nature_of_activity || '—'}</dd>
            </div>
            <div>
              <dt>Registered address</dt>
              <dd>{c.registered_address || '—'}</dd>
            </div>
            <div>
              <dt>Point of contact</dt>
              <dd>
                <div>{c.poc_name || '—'}{c.poc_designation ? ` (${c.poc_designation})` : ''}</div>
                <div className="mono small">{c.poc_mobile || '—'}</div>
                {c.poc_email && <div className="small muted">{c.poc_email}</div>}
              </dd>
            </div>
            <div>
              <dt>Website</dt>
              <dd>
                {c.website ? (
                  <a className="link" href={c.website.startsWith('http') ? c.website : `https://${c.website}`} target="_blank" rel="noreferrer">
                    {c.website}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
            </div>
            <div>
              <dt>Lead code / referred by</dt>
              <dd>
                <Link className="link mono" to={`/leads?open=${c.lead_id}`}>
                  {c.lead_code}
                </Link>
                <div className="small muted">
                  {c.lead_date ? fmtDate(c.lead_date) : ''}
                  {c.lead_source ? ` · ${c.lead_source}` : ''}
                  {c.referred_by ? ` · ${c.referred_by}` : ''}
                </div>
              </dd>
            </div>
            <div>
              <dt>Client since & ownership</dt>
              <dd>
                <div className="nowrap tnum">{fmtDate(c.onboarded_date)}</div>
                <div className="row wrap small muted" style={{ gap: 6, marginTop: 4 }}>
                  {c.assigned_to_name && <StaffAvatar name={c.assigned_to_name} size={20} />}
                  <span>
                    Owner: {c.assigned_to_name || '—'}
                    {c.assigned_intern_name ? ` · Intern: ${c.assigned_intern_name}` : ''}
                    {c.itr_preparer_name ? ` · ITR: ${c.itr_preparer_name}` : ''}
                  </span>
                </div>
              </dd>
            </div>
            <div>
              <dt>
                INC-20A <AutoMark />
              </dt>
              <dd>
                <StatusPill value={c.inc20a_filed ? 'Filed' : 'Not filed'} auto />
                {c.inc20a_filed_date && <div className="small muted">Filed {fmtDate(c.inc20a_filed_date)}</div>}
              </dd>
            </div>
            <div>
              <dt>
                Auditor appointment <AutoMark />
              </dt>
              <dd>
                <StatusPill value={c.auditor_by_earendil ? 'By Earendil (Yes)' : 'No'} tone={c.auditor_by_earendil ? 'info' : 'neutral'} auto />
                {c.auditor_period_from && (
                  <div className="small mono muted">
                    {fmtDate(c.auditor_period_from)} → {c.auditor_period_to ? fmtDate(c.auditor_period_to) : '1st AGM'}
                  </div>
                )}
              </dd>
            </div>
            <div>
              <dt>
                Services handled <AutoMark />
              </dt>
              <dd>
                {d.services.length ? (
                  <div className="row wrap" style={{ gap: 4 }}>
                    {d.services.map((s) => (
                      <span key={s.service} className="pill info">
                        {s.service} ({s.count})
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="muted small">None completed yet</span>
                )}
              </dd>
            </div>
            <div>
              <dt>
                KYC status {d.kyc?.started && <AutoMark label="from KYC record" />}
              </dt>
              <dd className="row" style={{ gap: 6 }}>
                <StatusPill value={c.kyc_status || 'Pending'} auto={!!d.kyc?.started} />
                <button type="button" className="btn ghost sm" onClick={() => setTab('kyc')}>
                  KYC record
                </button>
              </dd>
            </div>
          </dl>

          <hr className="sep" />

          {/* Portal Logins (3.3) */}
          <div className="stack-sm">
            <div className="row wrap">
              <h4>Portal logins (encrypted · masked · every view logged)</h4>
              <div className="spacer" />
              {c.gst_registered ? (
                <button type="button" className="btn sm" onClick={() => setGstTypesOpen(true)}>
                  GST return types ({gstTypes.join(', ')})
                </button>
              ) : null}
            </div>
            {renderCred('it', 'Income tax', c.it_login)}
            {renderCred('gst', 'GST portal', c.gst_login)}
          </div>

          <hr className="sep" />

          {/* Group structure & linked sibling entities (3.5 & 5.3) */}
          <div className="stack-sm">
            <div className="row">
              <h4>Group structure & linked records</h4>
              <div className="spacer" />
              {can('edit') && (
                <button type="button" className="btn sm" onClick={() => setGroupOpen(true)}>
                  <Plus size={13} />
                  <span>Add group company</span>
                </button>
              )}
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {d.groups.map((g) => (
                <span key={g.id} className="pill">
                  <span>{g.relation}:</span>
                  {g.linked_client_id ? (
                    <Link className="link" to={`/clients/${g.linked_client_id}`}>
                      {g.linked_name || g.name} ({g.linked_lead_code})
                    </Link>
                  ) : (
                    <strong>{g.name}</strong>
                  )}
                  {(g.coi || g.coi_no) && (
                    <span className="muted">
                      ({[g.coi_no && `COI ${g.coi_no}`, g.coi_date && fmtDate(g.coi_date), g.coi].filter(Boolean).join(' · ')})
                    </span>
                  )}
                  {can('edit') && (
                    <button
                      type="button"
                      className="btn ghost sm icon"
                      style={{ width: 18, height: 18 }}
                      onClick={() => delGroupMut.mutate(g.id)}
                      aria-label="Remove group"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {d.groupOf.map((g, i) => (
                <span key={`rev-${i}`} className="pill info">
                  <span>Linked from ({g.relation}):</span>
                  <Link className="link" to={`/clients/${g.id}`}>
                    {g.name} ({g.lead_code})
                  </Link>
                </span>
              ))}
              {d.siblings.map((s) => (
                <span key={`sib-${s.id}`} className="pill accent">
                  <span>Same lead ({s.lead_code}):</span>
                  <Link className="link" to={`/clients/${s.id}`}>
                    {s.name}
                  </Link>
                </span>
              ))}
              {!d.groups.length && !d.groupOf.length && !d.siblings.length && (
                <span className="small muted">No parent, subsidiary, foreign shareholder, or sibling entity linked.</span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <CustomFieldsCard entity="client" id={c.id} />
        <PortalAccessCard clientId={c.id} defaultName={c.poc_name} defaultEmail={c.poc_email} />
      </div>

      {/* Directors (3.1) */}
      <div className="panel">
        <div className="panel-head">
          <h2>Directors ({d.directors.length})</h2>
          <div className="spacer" />
          {can('edit') && (
            <button type="button" className="btn sm" onClick={() => setDirModal('new')}>
              <Plus size={13} />
              <span>Add director</span>
            </button>
          )}
        </div>
        {!d.directors.length ? (
          <EmptyState title="No directors recorded" desc="Add director PAN, DIN, MCA login, and DSC details." />
        ) : (
          <div className="table-wrap">
            <table className="t dense">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Address</th>
                  <th>PAN</th>
                  <th>DIN</th>
                  <th>DIN active</th>
                  <th>MCA login</th>
                  <th>DSC with Earendil</th>
                  <th>DSC reg / expiry</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {d.directors.map((dir) => {
                  const key = `director:${dir.id}`;
                  const rev = revealed[key];
                  return (
                    <tr key={dir.id}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{dir.name}</div>
                        {(dir.mobile || dir.email) && (
                          <div className="small muted mono">
                            {dir.mobile || ''} {dir.email ? `· ${dir.email}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="wrap">{dir.address || '—'}</td>
                      <td className="mono">{dir.pan || '—'}</td>
                      <td className="mono">{dir.din || '—'}</td>
                      <td>
                        <StatusPill value={dir.din_active ? 'Yes' : 'No'} tone={dir.din_active ? 'good' : 'bad'} />
                      </td>
                      <td>
                        {rev ? (
                          <div className="cred">
                            <span>{rev.username}</span>/<span>{rev.password}</span>
                            <button
                              type="button"
                              className="btn ghost sm icon"
                              onClick={() => setRevealed((p) => { const n = { ...p }; delete n[key]; return n; })}
                            >
                              <EyeOff size={12} />
                            </button>
                          </div>
                        ) : dir.mca_login?.set ? (
                          <div className="cred">
                            <span>{dir.mca_login.username}</span>/<span>••••</span>
                            {d.permissions.view_sensitive && (
                              <button type="button" className="btn sm" onClick={() => revealMut.mutate(key)}>
                                <Eye size={12} />
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="faint">—</span>
                        )}
                      </td>
                      <td>
                        <StatusPill value={dir.dsc_with_earendil ? 'Yes' : 'No'} tone={dir.dsc_with_earendil ? 'info' : 'neutral'} />
                      </td>
                      <td className="mono small">
                        <div>Reg: {fmtDate(dir.dsc_reg_date)}</div>
                        <div>Exp: {fmtDate(dir.dsc_expiry_date)}</div>
                      </td>
                      <td>
                        <div className="row">
                          {can('edit') && (
                            <button type="button" className="btn ghost sm" onClick={() => setDirModal(dir)}>
                              Edit
                            </button>
                          )}
                          {can('delete') && (
                            <button
                              type="button"
                              className="btn ghost sm icon danger"
                              onClick={() => {
                                if (window.confirm(`Remove director ${dir.name}?`)) delDirMut.mutate(dir.id);
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom tabs */}
      <div className="panel">
        <div className="tabs" style={{ padding: '0 16px' }}>
          <button type="button" aria-selected={tab === 'tasks'} onClick={() => setTab('tasks')}>
            Task history <span className="count">{d.tasks.length}</span>
          </button>
          <button type="button" aria-selected={tab === 'timeline'} onClick={() => setTab('timeline')}>
            Timeline & notes
          </button>
          {can('billing') && (
            <button type="button" aria-selected={tab === 'billing'} onClick={() => setTab('billing')}>
              Billing
            </button>
          )}
          <button type="button" aria-selected={tab === 'documents'} onClick={() => setTab('documents')}>
            Documents
          </button>
          <button type="button" aria-selected={tab === 'compliance'} onClick={() => setTab('compliance')}>
            GST & Compliance status
          </button>
          <button type="button" aria-selected={tab === 'kyc'} onClick={() => setTab('kyc')}>
            KYC record{' '}
            <span className="count">
              {d.kyc ? `${d.kyc.items.filter((i) => i.status === 'Received' || i.status === 'Verified').length}/${d.kyc.items.filter((i) => i.status !== 'Not applicable').length}` : ''}
            </span>
          </button>
          <button type="button" aria-selected={tab === 'followups'} onClick={() => setTab('followups')}>
            Follow-up log <span className="count">{d.followups.length}</span>
          </button>
          <button type="button" aria-selected={tab === 'reminders'} onClick={() => setTab('reminders')}>
            Reminders sent <span className="count">{d.reminders.length}</span>
          </button>
          <button type="button" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}>
            Status & reassignment log <span className="count">{d.history.length}</span>
          </button>
        </div>

        {tab === 'tasks' && (
          <div>
            <div className="filters">
              <select className="input" value={tYear} onChange={(e) => setTYear(e.target.value)}>
                <option value="">All years</option>
                {Array.from(new Set(d.tasks.map((t) => t.created_at.slice(0, 4)))).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select className="input" value={tStatus} onChange={(e) => setTStatus(e.target.value)}>
                <option value="">All statuses</option>
                {(meta?.taskStatuses || []).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select className="input" value={tAssignee} onChange={(e) => setTAssignee(e.target.value)}>
                <option value="">All assignees</option>
                {(meta?.users || []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
              <select className="input" value={tNature} onChange={(e) => setTNature(e.target.value)}>
                <option value="">All natures of work</option>
                {Array.from(new Set(d.tasks.map((t) => t.nature_of_work))).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            {!filteredTasks.length ? (
              <EmptyState title="No tasks" desc="Create a task for this client to track work and billing." />
            ) : (
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>S.No</th>
                      <th>Created</th>
                      <th>Nature of work</th>
                      <th>Reference no.</th>
                      <th>Assignee</th>
                      <th>Reporting to</th>
                      <th>Due date</th>
                      <th>Completed</th>
                      <th>Task status</th>
                      <th>Payment status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTasks.map((t, idx) => (
                      <tr key={t.id} className="clickable" onClick={() => setActiveTaskId(t.id)}>
                        <td className="mono">{idx + 1}</td>
                        <td className="nowrap tnum">{fmtDate(t.created_at)}</td>
                        <td style={{ fontWeight: 500 }}>
                          {t.nature_of_work}
                          {t.period_month ? ` · ${fmtMonth(t.period_month)}` : t.period_fy ? ` · FY ${t.period_fy}` : ''}
                        </td>
                        <td className="mono">{t.reference_no}</td>
                        <td>{t.assignee_name || '—'}</td>
                        <td>{t.reporting_to_name || '—'}</td>
                        <td className="nowrap tnum" style={{ color: isOverdue(t.due_date, t.status, meta?.today) ? "var(--bad)" : undefined, fontWeight: isOverdue(t.due_date, t.status, meta?.today) ? 500 : undefined }}>
                          {fmtDate(t.due_date)}
                        </td>
                        <td className="nowrap tnum">{fmtDate(t.completed_at)}</td>
                        <td>
                          <StatusPill value={t.status} />
                        </td>
                        <td>
                          <StatusPill value={t.payment_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'compliance' && (
          <div className="panel-body stack">
            {/* Annual compliance filtered to this client */}
            <div className="stack-sm">
              <div className="row wrap">
                <h3>Annual compliance (FY {activeCfy})</h3>
                <StatusPill value={d.compliance.overall} auto />
                <div className="spacer" />
                <select className="input mono" style={{ width: 'auto' }} value={cfy || activeCfy} onChange={(e) => setCfy(e.target.value)}>
                  {(meta?.fyList || [activeCfy]).map((f) => (
                    <option key={f} value={f}>
                      FY {f}
                    </option>
                  ))}
                </select>
                <Link className="btn sm" to={`/compliance?fy=${activeCfy}&q=${encodeURIComponent(c.lead_code)}`}>
                  Open in tracker
                </Link>
              </div>
              {(() => {
                const defs = meta?.complianceItems || [];
                const applicable = d.compliance.items.filter((it) => {
                  const cell = d.compliance.row[it.key];
                  const def = defs.find((x) => x.key === it.key);
                  return cell && !cell.na && def && def.done.length > 0;
                });
                const completed = applicable.filter((it) => {
                  const def = defs.find((x) => x.key === it.key);
                  return def?.done.includes(d.compliance.row[it.key]?.value || '');
                });
                const pct = applicable.length ? Math.round((completed.length / applicable.length) * 100) : 0;
                return applicable.length ? (
                  <div className="row" style={{ gap: 12 }}>
                    <div className="bar-track" style={{ flex: 1 }}>
                      <div className="bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="mono small muted">
                      {completed.length} / {applicable.length} statutory items completed ({pct}%)
                    </span>
                  </div>
                ) : null;
              })()}
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      {d.compliance.items.map((it) => (
                        <th key={it.key}>{it.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      {d.compliance.items.map((it) => {
                        const cell = d.compliance.row[it.key];
                        return (
                          <td key={it.key}>
                            <StatusPill
                              value={cell?.na ? '–' : cell?.value}
                              na={cell?.na}
                              auto={cell?.source === 'auto' || cell?.source === 'carried' || cell?.source === 'master'}
                            />
                            {cell?.extra && <div className="small muted">{cell.extra}</div>}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* GST filtered to this client */}
            <div className="stack-sm">
              <div className="row wrap">
                <h3>GST returns (FY {activeFy})</h3>
                <div className="spacer" />
                <Link className="btn sm" to={`/gst?fy=${activeFy}&q=${encodeURIComponent(c.lead_code)}`}>
                  Open GST dashboard
                </Link>
              </div>
              {!gstTypes.length ? (
                <div className="small muted">Client is not GST registered.</div>
              ) : (
                <div className="table-wrap">
                  <table className="t dense">
                    <thead>
                      <tr>
                        <th>Return</th>
                        {d.gst.months.map((m) => (
                          <th key={m}>{fmtMonth(m)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {gstTypes.map((rt) => (
                        <tr key={rt}>
                          <td style={{ fontWeight: 500 }}>{rt}</td>
                          {d.gst.months.map((m) => {
                            const cell = gstMap.get(`${m}|${rt}`);
                            const beforeReg = c.gst_reg_date && m < c.gst_reg_date.slice(0, 7);
                            return (
                              <td key={m}>
                                {beforeReg ? (
                                  <StatusPill value="NA" na />
                                ) : cell ? (
                                  <div>
                                    <StatusPill value={cell.status} auto={cell.source === 'auto'} />
                                    {cell.nature && <div className="small muted">{cell.nature}</div>}
                                  </div>
                                ) : (
                                  <span className="faint">—</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'followups' && (
          <div className="panel-body stack-sm">
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (followupNote.trim()) followupMut.mutate();
              }}
            >
              <input
                className="input"
                value={followupNote}
                onChange={(e) => setFollowupNote(e.target.value)}
                placeholder="Add dated follow-up note…"
              />
              <button type="submit" className="btn primary" disabled={!followupNote.trim() || followupMut.isPending}>
                Log follow-up
              </button>
            </form>
            {!d.followups.length ? (
              <EmptyState title="No follow-ups logged" />
            ) : (
              <ul className="timeline">
                {d.followups.map((f) => (
                  <li key={f.id}>
                    <time>{fmtDateTime(f.at)}</time>
                    <div>
                      <div>{f.note}</div>
                      <div className="small muted">
                        {f.user_name || 'System'}
                        {f.topic ? ` · ${f.topic}` : ''}
                        {f.fy ? ` · FY ${f.fy}` : ''}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'reminders' && (
          <div className="panel-body">
            {!d.reminders.length ? (
              <EmptyState title="No reminders sent yet" />
            ) : (
              <table className="t dense">
                <thead>
                  <tr>
                    <th>Sent at</th>
                    <th>Channel</th>
                    <th>Template / type</th>
                    <th>Recipient</th>
                    <th>Status</th>
                    <th>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {d.reminders.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap tnum">{fmtDateTime(r.sent_at)}</td>
                      <td>
                        <StatusPill value={r.channel} />
                      </td>
                      <td>{r.template_name || r.reminder_type || '—'}</td>
                      <td className="mono">{r.recipient}</td>
                      <td>
                        <StatusPill value={r.status} />
                      </td>
                      <td className="wrap small">{r.body}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'kyc' && d.kyc && <KycPanel clientId={c.id} kyc={d.kyc} editable={can('edit')} />}

        {tab === 'timeline' && <ClientTimelinePanel clientId={c.id} />}
        {tab === 'billing' && can('billing') && <ClientBillingPanel clientId={c.id} />}
        {tab === 'documents' && <ClientDocumentsPanel clientId={c.id} kycItems={d.kyc?.items || []} tasks={d.tasks} />}

        {tab === 'activity' && (
          <div className="panel-body">
            {!d.history.length ? (
              <EmptyState title="No task history recorded" />
            ) : (
              <ul className="timeline">
                {d.history.map((h) => (
                  <li key={h.id}>
                    <time>{fmtDateTime(h.at)}</time>
                    <div>
                      <div>
                        <span className="mono small">{h.reference_no}</span> · <strong>{h.field}</strong>:{' '}
                        {h.old_value ? `${h.old_value} → ` : ''}
                        {h.new_value ?? '—'}
                      </div>
                      {(h.user_name || h.note) && (
                        <div className="small muted">
                          {h.user_name || 'Auto'}
                          {h.note ? ` · ${h.note}` : ''}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Modals & Drawers */}
      <ClientFormModal open={editOpen} onClose={() => setEditOpen(false)} initial={c} />
      <TaskFormModal open={newTaskOpen} onClose={() => setNewTaskOpen(false)} defaultClientId={c.id} />
      <TaskDrawer taskId={activeTaskId} onClose={() => setActiveTaskId(null)} />
      <SendReminderModal target={remTarget} onClose={() => setRemTarget(null)} />

      <CredentialModal
        clientId={c.id}
        target={credModal}
        onClose={() => setCredModal(null)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['client', id] })}
      />

      <DirectorModal
        clientId={c.id}
        director={dirModal}
        canEditSensitive={d.permissions.edit_sensitive}
        onClose={() => setDirModal(null)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['client', id] })}
      />

      <GroupModal
        clientId={c.id}
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['client', id] })}
      />

      <GstTypesModal
        clientId={c.id}
        open={gstTypesOpen}
        current={gstTypes}
        onClose={() => setGstTypesOpen(false)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['client', id] })}
      />
    </div>
  );
}

function CredentialModal({
  clientId,
  target,
  onClose,
  onSaved,
}: {
  clientId: number;
  target: { field: 'it' | 'gst'; label: string } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (target) {
      setUsername('');
      setPassword('');
      setNotes('');
    }
  }, [target]);

  const mut = useMutation({
    mutationFn: (clear?: boolean) =>
      api(`/clients/${clientId}/credentials`, {
        method: 'PUT',
        body: clear ? { field: target!.field, clear: true } : { field: target!.field, username, password, notes },
      }),
    onSuccess: () => {
      toast.success('Portal credentials updated (encrypted)');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!target) return null;
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={`Update ${target.label} credentials`}
      footer={
        <>
          <button type="button" className="btn danger" onClick={() => mut.mutate(true)}>
            Clear
          </button>
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !username.trim()} onClick={() => mut.mutate(false)}>
            Save encrypted
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="field">
          <label className="req">Username / Login ID</label>
          <input className="input mono" value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <div className="field">
          <label className="req">Password</label>
          <input className="input mono" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="field">
          <label>Notes</label>
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

function DirectorModal({
  clientId,
  director,
  canEditSensitive,
  onClose,
  onSaved,
}: {
  clientId: number;
  director: DirectorRecord | 'new' | null;
  canEditSensitive: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = director === 'new';
  const d = director && director !== 'new' ? director : null;

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [pan, setPan] = useState('');
  const [din, setDin] = useState('');
  const [dinActive, setDinActive] = useState(true);
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [isPoc, setIsPoc] = useState(false);
  const [dscWith, setDscWith] = useState(false);
  const [dscReg, setDscReg] = useState('');
  const [dscExp, setDscExp] = useState('');
  const [mcaUser, setMcaUser] = useState('');
  const [mcaPass, setMcaPass] = useState('');
  const [clearMca, setClearMca] = useState(false);

  useEffect(() => {
    if (!director) return;
    setName(d?.name || '');
    setAddress(d?.address || '');
    setPan(d?.pan || '');
    setDin(d?.din || '');
    setDinActive(d ? !!d.din_active : true);
    setMobile(d?.mobile || '');
    setEmail(d?.email || '');
    setIsPoc(!!d?.is_poc);
    setDscWith(!!d?.dsc_with_earendil);
    setDscReg(d?.dsc_reg_date || '');
    setDscExp(d?.dsc_expiry_date || '');
    setMcaUser('');
    setMcaPass('');
    setClearMca(false);
  }, [director, d]);

  const mut = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        name,
        address: address || null,
        pan: pan || null,
        din: din || null,
        din_active: dinActive,
        mobile: mobile || null,
        email: email || null,
        is_poc: isPoc,
        dsc_with_earendil: dscWith,
        dsc_reg_date: dscReg || null,
        dsc_expiry_date: dscExp || null,
      };
      if (canEditSensitive && clearMca) {
        body.mca_login = { clear: true };
      } else if (canEditSensitive && (mcaUser || mcaPass)) {
        body.mca_login = { username: mcaUser, password: mcaPass };
      }
      return isNew
        ? api(`/clients/${clientId}/directors`, { method: 'POST', body })
        : api(`/clients/${clientId}/directors/${d!.id}`, { method: 'PATCH', body });
    },
    onSuccess: () => {
      toast.success(isNew ? 'Director added' : 'Director updated');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!director) return null;
  return (
    <Modal
      open={!!director}
      onClose={onClose}
      title={isNew ? 'Add director' : `Edit director · ${d!.name}`}
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim()} onClick={() => mut.mutate()}>
            Save director
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g3">
          <div className="field">
            <label className="req">Director name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label>PAN</label>
            <input className="input mono" maxLength={10} value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} />
          </div>
          <div className="field">
            <label>DIN (8 digits)</label>
            <input className="input mono" maxLength={8} value={din} onChange={(e) => setDin(e.target.value)} />
          </div>
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Mobile</label>
            <input className="input mono" value={mobile} onChange={(e) => setMobile(e.target.value)} />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Address</label>
          <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div className="row wrap" style={{ gap: 16 }}>
          <label className="check">
            <input type="checkbox" checked={dinActive} onChange={(e) => setDinActive(e.target.checked)} />
            <span>DIN active</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={dscWith} onChange={(e) => setDscWith(e.target.checked)} />
            <span>DSC held with Earendil</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={isPoc} onChange={(e) => setIsPoc(e.target.checked)} />
            <span>Primary POC</span>
          </label>
        </div>
        <div className="grid g2">
          <div className="field">
            <label>DSC registration date</label>
            <input className="input mono" type="date" value={dscReg} onChange={(e) => setDscReg(e.target.value)} />
          </div>
          <div className="field">
            <label>DSC expiry date</label>
            <input className="input mono" type="date" value={dscExp} onChange={(e) => setDscExp(e.target.value)} />
          </div>
        </div>
        {canEditSensitive && (
          <div className="panel" style={{ padding: 12 }}>
            <div className="stack-sm">
              <div className="row">
                <span className="small muted">MCA login (leave blank to keep existing)</span>
                <div className="spacer" />
                {d?.mca_login?.set && (
                  <label className="check" style={{ minHeight: 24 }}>
                    <input type="checkbox" checked={clearMca} onChange={(e) => setClearMca(e.target.checked)} />
                    <span className="small">Clear saved login</span>
                  </label>
                )}
              </div>
              {!clearMca && (
                <div className="grid g2">
                  <input className="input mono" placeholder="MCA username" value={mcaUser} onChange={(e) => setMcaUser(e.target.value)} />
                  <input className="input mono" type="password" placeholder="MCA password" value={mcaPass} onChange={(e) => setMcaPass(e.target.value)} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function GroupModal({
  clientId,
  open,
  onClose,
  onSaved,
}: {
  clientId: number;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [relation, setRelation] = useState('Parent company');
  const [linkedClientId, setLinkedClientId] = useState('');
  const [name, setName] = useState('');
  const [coi, setCoi] = useState('India');
  const [coiNo, setCoiNo] = useState('');
  const [coiDate, setCoiDate] = useState('');

  const clientsQ = useQuery({
    queryKey: ['clients', 'picker'],
    queryFn: () => api<{ rows: { id: number; name: string; lead_code: string }[] }>('/clients'),
    enabled: open,
    staleTime: 60_000,
  });

  useEffect(() => {
    if (open) {
      setRelation('Parent company');
      setLinkedClientId('');
      setName('');
      setCoi('India');
      setCoiNo('');
      setCoiDate('');
    }
  }, [open]);

  const mut = useMutation({
    mutationFn: () =>
      api(`/clients/${clientId}/groups`, {
        method: 'POST',
        body: {
          relation,
          name,
          coi,
          coi_no: coiNo.trim() || null,
          coi_date: coiDate || null,
          linked_client_id: linkedClientId ? Number(linkedClientId) : null,
        },
      }),
    onSuccess: () => {
      toast.success('Group structure updated');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add parent / subsidiary / foreign shareholder"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim()} onClick={() => mut.mutate()}>
            Save link
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="field">
          <label className="req">Relation</label>
          <select className="input" value={relation} onChange={(e) => setRelation(e.target.value)}>
            <option value="Parent company">Parent company</option>
            <option value="Subsidiary">Subsidiary</option>
            <option value="Foreign shareholder">Foreign shareholder</option>
          </select>
        </div>
        <div className="field">
          <label>Link to an existing client in CRM (optional)</label>
          <select
            className="input"
            value={linkedClientId}
            onChange={(e) => {
              const cid = e.target.value;
              setLinkedClientId(cid);
              const found = clientsQ.data?.rows.find((x) => String(x.id) === cid);
              if (found) setName(found.name);
            }}
          >
            <option value="">External company / enter name below…</option>
            {(clientsQ.data?.rows || [])
              .filter((x) => x.id !== clientId)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({x.lead_code})
                </option>
              ))}
          </select>
        </div>
        <div className="field">
          <label className="req">Company / shareholder name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Company or foreign shareholder name" />
        </div>
        <div className="grid g2">
          <div className="field">
            <label htmlFor="coi-no">Certificate of incorporation no. (CIN / LLPIN / foreign reg. no.)</label>
            <input
              id="coi-no"
              className="input mono"
              value={coiNo}
              onChange={(e) => setCoiNo(e.target.value.toUpperCase())}
              placeholder={linkedClientId ? 'Taken from the linked client if blank' : ''}
            />
          </div>
          <div className="field">
            <label htmlFor="coi-date">Date of incorporation</label>
            <input id="coi-date" type="date" className="input" value={coiDate} onChange={(e) => setCoiDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="coi-country">Country of incorporation</label>
          <input id="coi-country" className="input" value={coi} onChange={(e) => setCoi(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

function GstTypesModal({
  clientId,
  open,
  current,
  onClose,
  onSaved,
}: {
  clientId: number;
  open: boolean;
  current: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { meta } = useAuth();
  const [selected, setSelected] = useState<string[]>(current);

  useEffect(() => {
    if (open) setSelected(current);
  }, [open, current]);

  const mut = useMutation({
    mutationFn: () => api(`/clients/${clientId}/gst-types`, { method: 'PUT', body: { types: selected } }),
    onSuccess: () => {
      toast.success('GST return types updated');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggle = (rt: string) =>
    setSelected((prev) => (prev.includes(rt) ? prev.filter((x) => x !== rt) : [...prev, rt]));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tracked GST return types"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending} onClick={() => mut.mutate()}>
            Save
          </button>
        </>
      }
    >
      <div className="stack-sm">
        {(meta?.gstReturnTypes || []).map((rt) => (
          <label key={rt} className="check">
            <input type="checkbox" checked={selected.includes(rt)} onChange={() => toggle(rt)} />
            <span>{rt}</span>
          </label>
        ))}
      </div>
    </Modal>
  );
}

function KycPanel({ clientId, kyc, editable }: { clientId: number; kyc: KycRecord; editable: boolean }) {
  const qc = useQueryClient();
  const mut = useMutation({
    mutationFn: (b: { director_id: number; doc_type: string; status: string; note?: string | null; received_date?: string | null }) =>
      api<{ ok: boolean; kyc_status: string | null }>(`/clients/${clientId}/kyc`, { method: 'PUT', body: b }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['client', String(clientId)] });
      qc.invalidateQueries({ queryKey: ['compliance'] });
      if (r.kyc_status) toast.success(`KYC status: ${r.kyc_status}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const parties = Array.from(new Set(kyc.items.map((i) => `${i.director_id}|${i.party}`)));
  const required = kyc.items.filter((i) => i.status !== 'Not applicable');
  const got = required.filter((i) => i.status === 'Received' || i.status === 'Verified').length;
  return (
    <div className="panel-body stack-sm">
      <div className="row wrap" style={{ gap: 8 }}>
        <StatusPill value={kyc.status} auto />
        <span className="small muted">
          {got} of {required.length} required documents received. KYC status on the client master and the compliance tracker
          is worked out from this list.
        </span>
      </div>
      {!kyc.started && (
        <div className="callout small">
          No documents recorded yet, so the client keeps its imported or manually set KYC status until the first entry here.
        </div>
      )}
      <div className="table-wrap">
        <table className="t dense">
          <thead>
            <tr>
              <th>Document</th>
              <th>Status</th>
              <th>Received</th>
              <th>Note</th>
              <th>Last updated</th>
            </tr>
          </thead>
          {parties.map((p) => {
            const [did, party] = p.split('|');
            const rows = kyc.items.filter((i) => String(i.director_id) === did);
            return (
              <tbody key={p}>
                <tr className="group-head">
                  <th colSpan={5} style={{ position: 'static' }}>
                    {did === '0' ? 'Entity documents' : `Director: ${party}`}
                  </th>
                </tr>
                {rows.map((i) => (
                  <tr key={`${i.director_id}-${i.doc_type}`}>
                    <td style={{ fontWeight: 500 }}>{i.doc_type}</td>
                    <td>
                      {editable ? (
                        <select
                          className="input"
                          style={{ width: 'auto', height: 30 }}
                          aria-label={`${i.doc_type} status`}
                          value={i.status}
                          disabled={mut.isPending}
                          onChange={(e) =>
                            mut.mutate({ director_id: i.director_id, doc_type: i.doc_type, status: e.target.value, note: i.note })
                          }
                        >
                          {KYC_DOC_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <StatusPill value={i.status} />
                      )}
                    </td>
                    <td className="nowrap tnum">{fmtDate(i.received_date)}</td>
                    <td>
                      {editable ? (
                        <input
                          className="input"
                          style={{ height: 30, minWidth: 160 }}
                          aria-label={`${i.doc_type} note`}
                          defaultValue={i.note || ''}
                          placeholder="Add note"
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v !== (i.note || ''))
                              mut.mutate({ director_id: i.director_id, doc_type: i.doc_type, status: i.status, note: v || null, received_date: i.received_date });
                          }}
                        />
                      ) : (
                        i.note || <span className="faint">—</span>
                      )}
                    </td>
                    <td className="small muted nowrap">
                      {i.updated_at ? `${fmtDateTime(i.updated_at)} · ${i.updated_by_name || ''}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
    </div>
  );
}
