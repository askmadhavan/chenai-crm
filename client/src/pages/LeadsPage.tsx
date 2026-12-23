import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Building2, Download, Plus, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { CustomFieldsCard } from '../components/Extras';
import { QuoteFormModal } from '../components/Platform';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime } from '../lib/format';
import type { ClientListRow, FollowupEntry, HistoryEntry, LeadRecord, ReminderRecord, TaskRecord } from '../lib/types';
import { AutoMark, Drawer, EmptyState, ErrorBox, LoadingTable, Modal, PageHead, Pagination, StaffAvatar, StatusPill } from '../components/ui';
import { TaskDrawer } from '../components/TaskDrawer';
import { SendReminderModal, type SendReminderTarget } from '../components/SendReminderModal';

interface LeadDetailResponse {
  lead: LeadRecord;
  entities: { id: number; name: string; entity_type: string; status: string; cin: string | null; incorporation_date: string | null }[];
  tasks: TaskRecord[];
  history: HistoryEntry[];
  messages: { id: number; channel: string; sender: string | null; subject: string | null; body: string | null; received_at: string }[];
  reminders: ReminderRecord[];
  followups: FollowupEntry[];
}

export function LeadsPage() {
  const { meta, can } = useAuth();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();

  const [qText, setQText] = useState(sp.get('q') || '');
  const [status, setStatus] = useState(sp.get('status') || '');
  const [source, setSource] = useState(sp.get('source') || '');
  const [referredBy, setReferredBy] = useState(sp.get('referred_by') || '');
  const [assignee, setAssignee] = useState(sp.get('assignee') || '');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);

  useEffect(() => {
    setPage(1);
  }, [qText, status, source, referredBy, assignee, limit]);

  const openId = sp.get('open') ? Number(sp.get('open')) : null;
  const setOpenId = (id: number | null) => {
    const next = new URLSearchParams(sp);
    if (id) next.set('open', String(id));
    else next.delete('open');
    setSp(next, { replace: true });
  };

  const [newOpen, setNewOpen] = useState(() => sp.get('new') === '1');
  useEffect(() => {
    if (sp.get('new') === '1') {
      setNewOpen(true);
      const next = new URLSearchParams(sp);
      next.delete('new');
      setSp(next, { replace: true });
    }
  }, [sp, setSp]);
  const [assignOpen, setAssignOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [dropOpen, setDropOpen] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
  const [remTarget, setRemTarget] = useState<SendReminderTarget | null>(null);

  const leadsQ = useQuery({
    queryKey: ['leads', { q: qText, status, source, referred_by: referredBy, assignee, page, limit }],
    queryFn: () =>
      api<{ rows: LeadRecord[]; total: number; page: number; limit: number; pages: number }>(
        `/leads${qs({ q: qText.trim(), status, source, referred_by: referredBy, assignee, page, limit })}`,
      ),
  });

  const detailQ = useQuery({
    queryKey: ['lead', String(openId)],
    queryFn: () => api<LeadDetailResponse>(`/leads/${openId}`),
    enabled: !!openId,
  });

  const rows = leadsQ.data?.rows || [];
  const total = leadsQ.data?.total ?? rows.length;
  const pages = leadsQ.data?.pages ?? 1;

  const handleExport = async () => {
    try {
      const full = await api<{ rows: LeadRecord[] }>(
        `/leads${qs({ q: qText.trim(), status, source, referred_by: referredBy, assignee, page: 1, limit: 10000 })}`,
      );
      await downloadExcel('leads', [
        {
          name: 'Leads',
          columns: [
            { key: 'lead_code', label: 'Lead code', width: 16 },
            { key: 'name', label: 'Name', width: 24 },
            { key: 'mobile', label: 'Mobile', width: 16 },
            { key: 'email', label: 'Email', width: 26 },
            { key: 'service_required', label: 'Service required', width: 32 },
            { key: 'referred_by', label: 'Referred by', width: 18 },
            { key: 'source', label: 'Source', width: 12 },
            { key: 'assignee_name', label: 'Assignee', width: 18 },
            { key: 'status', label: 'Status', width: 14 },
            { key: 'entity_count', label: 'Linked entities', type: 'number', width: 14 },
            { key: 'created_at', label: 'Created', type: 'date', width: 14 },
          ],
          rows: full.rows as any[],
        },
      ]);
      toast.success('Exported leads.xlsx');
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="page stack">
      <PageHead
        title="Leads"
        actions={
          <>
            {can('export') && (
              <button type="button" className="btn" onClick={handleExport} disabled={!rows.length}>
                <Download size={14} strokeWidth={1.5} />
                <span>Export Excel</span>
              </button>
            )}
            {can('create') && (
              <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
                <Plus size={15} strokeWidth={1.5} />
                <span>New lead</span>
              </button>
            )}
          </>
        }
      />

      <div className="panel">
        <div className="filters">
          <input
            className="input grow"
            placeholder="Filter by lead code, name, mobile, email, or service…"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
          />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(meta?.leadStatuses || []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All sources</option>
            {(meta?.leadSources || []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select className="input" value={referredBy} onChange={(e) => setReferredBy(e.target.value)}>
            <option value="">All referrals</option>
            {(meta?.referralSources || []).map((r) => (
              <option key={r.id} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
          <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">All assignees</option>
            {(meta?.users || []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>

        {leadsQ.error && (
          <div className="panel-body">
            <ErrorBox error={leadsQ.error} onRetry={() => leadsQ.refetch()} />
          </div>
        )}
        {leadsQ.isLoading ? (
          <LoadingTable cols={7} rows={6} />
        ) : !rows.length ? (
          <EmptyState
            title="No leads match your filters"
            desc="Create a manual lead or receive inbound enquiries via WhatsApp and email."
            action={
              can('create') ? (
                <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
                  <UserPlus size={14} strokeWidth={1.5} />
                  <span>New lead</span>
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Lead code</th>
                    <th>Name</th>
                    <th>Contact</th>
                    <th>Service required</th>
                    <th>Referred by</th>
                    <th>Source</th>
                    <th>Assignee</th>
                    <th>Status</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((l) => (
                    <tr key={l.id} className="clickable" onClick={() => setOpenId(l.id)}>
                      <td className="mono">{l.lead_code}</td>
                      <td>
                        <div className="cell-title" title={l.name}>
                          {l.name}
                        </div>
                        {l.entity_count > 0 && (
                          <div className="cell-sub">
                            {l.entity_count} linked {l.entity_count === 1 ? 'entity' : 'entities'}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="mono">{l.mobile || '—'}</div>
                        {l.email && (
                          <div className="cell-sub" title={l.email}>
                            {l.email}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="cell-clip" title={l.service_required || undefined}>
                          {l.service_required || '—'}
                        </div>
                      </td>
                      <td>{l.referred_by || '—'}</td>
                      <td>
                        <StatusPill value={l.source} />
                      </td>
                      <td>
                        {l.assignee_name ? (
                          <div className="row" style={{ gap: 7 }}>
                            <StaffAvatar name={l.assignee_name} size={22} />
                            <span className="nowrap">{l.assignee_name}</span>
                          </div>
                        ) : (
                          <span className="faint">Unassigned</span>
                        )}
                      </td>
                      <td>
                        <StatusPill value={l.status} />
                      </td>
                      <td className="nowrap tnum">{fmtDate(l.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} limit={limit} total={total} pages={pages} onPage={setPage} onLimit={setLimit} />
          </>
        )}
      </div>

      {/* Create Lead Modal */}
      <NewLeadModal open={newOpen} onClose={() => setNewOpen(false)} onCreated={(id) => setOpenId(id)} />

      {/* Lead Detail Drawer */}
      <LeadDrawer
        leadId={openId}
        detail={detailQ.data}
        loading={detailQ.isLoading}
        error={detailQ.error}
        onClose={() => setOpenId(null)}
        onAssign={() => setAssignOpen(true)}
        onConvert={() => setConvertOpen(true)}
        onDrop={() => setDropOpen(true)}
        onOpenTask={(tid) => setActiveTaskId(tid)}
        onSendReminder={(t) => setRemTarget(t)}
        onRefresh={() => {
          detailQ.refetch();
          qc.invalidateQueries({ queryKey: ['leads'] });
        }}
      />

      {/* Assign Task to Lead */}
      {openId && (
        <AssignLeadModal
          open={assignOpen}
          lead={detailQ.data?.lead || null}
          onClose={() => setAssignOpen(false)}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ['lead', String(openId)] });
            qc.invalidateQueries({ queryKey: ['leads'] });
            qc.invalidateQueries({ queryKey: ['tasks'] });
          }}
        />
      )}

      {/* Convert / Link Lead to Entity */}
      {openId && (
        <ConvertLeadModal
          open={convertOpen}
          lead={detailQ.data?.lead || null}
          onClose={() => setConvertOpen(false)}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ['lead', String(openId)] });
            qc.invalidateQueries({ queryKey: ['leads'] });
            qc.invalidateQueries({ queryKey: ['clients'] });
          }}
        />
      )}

      {/* Drop Lead Modal */}
      {openId && (
        <DropLeadModal
          open={dropOpen}
          lead={detailQ.data?.lead || null}
          onClose={() => setDropOpen(false)}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ['lead', String(openId)] });
            qc.invalidateQueries({ queryKey: ['leads'] });
          }}
        />
      )}

      <TaskDrawer taskId={activeTaskId} onClose={() => setActiveTaskId(null)} />
      <SendReminderModal target={remTarget} onClose={() => setRemTarget(null)} />
    </div>
  );
}

function NewLeadModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [service, setService] = useState('');
  const [referredBy, setReferredBy] = useState('');
  const [refDetail, setRefDetail] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    setName('');
    setMobile('');
    setEmail('');
    setService('');
    setReferredBy(meta?.referralSources.find((r) => r.active)?.name || '');
    setRefDetail('');
    setAssigneeId('');
    setNotes('');
  }, [open, meta?.referralSources]);

  const mut = useMutation({
    mutationFn: () =>
      api<{ id: number; lead_code: string }>('/leads', {
        method: 'POST',
        body: {
          name,
          mobile: mobile || null,
          email: email || null,
          service_required: service || null,
          referred_by: referredBy || null,
          referred_by_detail: refDetail || null,
          assignee_id: assigneeId ? Number(assigneeId) : null,
          notes: notes || null,
        },
      }),
    onSuccess: (res) => {
      toast.success(`Lead ${res.lead_code} created`);
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      onCreated(res.id);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New lead"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim()} onClick={() => mut.mutate()}>
            {mut.isPending ? 'Creating…' : 'Create lead'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="callout">
          <AutoMark label="auto lead code" /> A unique, permanent lead code (e.g. <span className="mono">LD-2612-0001</span>) is assigned automatically on creation.
        </div>
        <div className="field">
          <label className="req">Contact / promoter name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ravi Kumar" />
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Mobile</label>
            <input className="input mono" value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="9876543210" />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ravi@example.com" />
          </div>
        </div>
        <div className="field">
          <label>Requirement of service</label>
          <input
            className="input"
            value={service}
            onChange={(e) => setService(e.target.value)}
            placeholder="Private limited incorporation, GST registration…"
          />
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Referred by</label>
            <select className="input" value={referredBy} onChange={(e) => setReferredBy(e.target.value)}>
              <option value="">—</option>
              {(meta?.referralSources || [])
                .filter((r) => r.active)
                .map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field">
            <label>Initial assignee</label>
            <select className="input" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">Unassigned</option>
              {(meta?.users || [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Referral detail (optional)</label>
          <input className="input" value={refDetail} onChange={(e) => setRefDetail(e.target.value)} placeholder="Name of referring client or campaign" />
        </div>
        <div className="field">
          <label>Notes</label>
          <textarea className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

function LeadDrawer({
  leadId,
  detail,
  loading,
  error,
  onClose,
  onAssign,
  onConvert,
  onDrop,
  onOpenTask,
  onSendReminder,
  onRefresh,
}: {
  leadId: number | null;
  detail?: LeadDetailResponse;
  loading: boolean;
  error: unknown;
  onClose: () => void;
  onAssign: () => void;
  onConvert: () => void;
  onDrop: () => void;
  onOpenTask: (id: number) => void;
  onSendReminder: (t: SendReminderTarget) => void;
  onRefresh: () => void;
}) {
  const { meta, can } = useAuth();
  const [quoteOpen, setQuoteOpen] = useState(false);
  const l = detail?.lead;

  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [service, setService] = useState('');
  const [referredBy, setReferredBy] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [notes, setNotes] = useState('');
  const [followupNote, setFollowupNote] = useState('');

  useEffect(() => {
    if (!l) return;
    setName(l.name || '');
    setMobile(l.mobile || '');
    setEmail(l.email || '');
    setService(l.service_required || '');
    setReferredBy(l.referred_by || '');
    setAssigneeId(l.assignee_id ? String(l.assignee_id) : '');
    setNotes(l.notes || '');
  }, [l]);

  const updateMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/leads/${leadId}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast.success('Lead updated');
      onRefresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const followupMut = useMutation({
    mutationFn: () => api(`/leads/${leadId}/followups`, { method: 'POST', body: { note: followupNote } }),
    onSuccess: () => {
      setFollowupNote('');
      toast.success('Follow-up added');
      onRefresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Drawer
      open={!!leadId}
      onClose={onClose}
      title={
        <span className="row wrap">
          <span className="code strong">{l?.lead_code}</span>
          <span>{l?.name || 'Lead'}</span>
        </span>
      }
      subtitle={
        l ? (
          <span className="row wrap">
            <StatusPill value={l.status} />
            <StatusPill value={l.source} />
            <span className="muted">Created {fmtDateTime(l.created_at)}</span>
          </span>
        ) : undefined
      }
      footer={
        l && (
          <>
            {l.status !== 'Dropped' && can('delete') && (
              <button type="button" className="btn danger" onClick={onDrop}>
                Drop lead
              </button>
            )}
            {l.status === 'Dropped' && can('edit') && (
              <button
                type="button"
                className="btn"
                onClick={() => updateMut.mutate({ status: l.assignee_id ? 'Assigned' : 'New' })}
              >
                Re-open lead
              </button>
            )}
            <div className="spacer" />
            {can('send_reminders') && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  onSendReminder({
                    leadId: l.id,
                    clientName: l.name,
                    leadCode: l.lead_code,
                    defaultReminderType: 'Pending documents',
                  })
                }
              >
                <Bell size={14} strokeWidth={1.5} />
                <span>Send reminder</span>
              </button>
            )}
            {can('create') && l.status !== 'Dropped' && (
              <>
                <button type="button" className="btn" onClick={() => setQuoteOpen(true)}>
                  Quotation
                </button>
                <button type="button" className="btn" onClick={onAssign}>
                  Assign work
                </button>
                <button type="button" className="btn primary" onClick={onConvert}>
                  <Building2 size={14} strokeWidth={1.5} />
                  <span>Link / Convert to entity</span>
                </button>
              </>
            )}
          </>
        )
      }
    >
      {loading && <LoadingTable cols={2} rows={5} />}
      {!!error && <ErrorBox error={error} onRetry={onRefresh} />}
      {l && detail && (
        <div className="stack">
          {/* Guided Lifecycle Stepper */}
          <div className="stepper">
            <span className="step-item done">
              <span className="step-dot">1</span>
              <span>Lead captured ({l.lead_code})</span>
            </span>
            <span className="step-sep">→</span>
            <span className={`step-item ${detail.tasks.length > 0 || l.status !== 'New' ? 'done' : 'current'}`}>
              <span className="step-dot">2</span>
              <span>Work assigned ({detail.tasks.length})</span>
            </span>
            <span className="step-sep">→</span>
            <span className={`step-item ${detail.entities.length > 0 ? 'done' : detail.tasks.length > 0 ? 'current' : ''}`}>
              <span className="step-dot">3</span>
              <span>Entity linked ({detail.entities.length})</span>
            </span>
          </div>
          <CustomFieldsCard entity="lead" id={l.id} compact />
          <QuoteFormModal open={quoteOpen} onClose={() => setQuoteOpen(false)} leadId={l.id} onCreated={(id) => { window.location.href = `/billing?tab=quotes&quote=${id}`; }} />

          {l.status !== 'Dropped' && can('create') && detail.tasks.length === 0 && (
            <div className="quick-bar">
              <span className="small">
                <strong>Next step:</strong> Assign the first service task (e.g. DSC, Name reservation, GST) to start tracking work and advance received.
              </span>
              <div className="spacer" />
              <button type="button" className="btn primary sm" onClick={onAssign}>
                Assign first task
              </button>
            </div>
          )}

          {l.status !== 'Dropped' && can('create') && detail.tasks.length > 0 && detail.entities.length === 0 && (
            <div className="quick-bar">
              <span className="small">
                <strong>Next step:</strong> Once incorporated, link this individual lead to the registered entity to carry forward code <span className="mono">{l.lead_code}</span>.
              </span>
              <div className="spacer" />
              <button type="button" className="btn primary sm" onClick={onConvert}>
                Link to entity
              </button>
            </div>
          )}

          {l.status === 'Dropped' && l.drop_reason && (
            <div className="callout warn">
              <strong>Dropped:</strong> {l.drop_reason}
            </div>
          )}

          {/* Linked Entities (5.3) */}
          <section className="stack-sm">
            <div className="row">
              <h3>Linked client entities ({detail.entities.length})</h3>
              <span className="small muted">Retains code {l.lead_code}</span>
            </div>
            {detail.entities.length ? (
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>Entity</th>
                      <th>Type</th>
                      <th>CIN</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.entities.map((e) => (
                      <tr key={e.id}>
                        <td>
                          <Link className="link" to={`/clients/${e.id}`} onClick={onClose}>
                            {e.name}
                          </Link>
                        </td>
                        <td>{e.entity_type}</td>
                        <td className="mono">{e.cin || '—'}</td>
                        <td>
                          <StatusPill value={e.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="small muted">Not yet linked to a registered company/entity.</div>
            )}
          </section>

          <hr className="sep" />

          {/* Lead fields */}
          <section className="stack-sm">
            <h3>Lead details</h3>
            <div className="grid g2">
              <div className="field">
                <label>Name</label>
                <input className="input" disabled={!can('edit')} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="field">
                <label>Referred by</label>
                <select className="input" disabled={!can('edit')} value={referredBy} onChange={(e) => setReferredBy(e.target.value)}>
                  <option value="">—</option>
                  {(meta?.referralSources || []).map((r) => (
                    <option key={r.id} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Mobile</label>
                <input className="input mono" disabled={!can('edit')} value={mobile} onChange={(e) => setMobile(e.target.value)} />
              </div>
              <div className="field">
                <label>Email</label>
                <input className="input" disabled={!can('edit')} value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="field">
                <label>Service required</label>
                <input className="input" disabled={!can('edit')} value={service} onChange={(e) => setService(e.target.value)} />
              </div>
              <div className="field">
                <label>Assignee</label>
                <select
                  className="input"
                  disabled={l.assignee_id ? !can('reassign') : !can('edit')}
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {(meta?.users || [])
                    .filter((u) => u.active)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label>Notes</label>
              <textarea className="input" rows={2} disabled={!can('edit')} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {can('edit') && (
              <div>
                <button
                  type="button"
                  className="btn sm primary"
                  disabled={updateMut.isPending}
                  onClick={() =>
                    updateMut.mutate({
                      name,
                      mobile: mobile || null,
                      email: email || null,
                      service_required: service || null,
                      referred_by: referredBy || null,
                      notes: notes || null,
                      ...(assigneeId ? { assignee_id: Number(assigneeId) } : { assignee_id: null }),
                    })
                  }
                >
                  Save lead
                </button>
              </div>
            )}
          </section>

          <hr className="sep" />

          {/* Tasks on this lead */}
          <section className="stack-sm">
            <h3>Tasks ({detail.tasks.length})</h3>
            {detail.tasks.length ? (
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>Ref</th>
                      <th>Work</th>
                      <th>Assignee</th>
                      <th>Status</th>
                      <th>Payment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.tasks.map((t) => (
                      <tr key={t.id} className="clickable" onClick={() => onOpenTask(t.id)}>
                        <td className="mono">{t.reference_no}</td>
                        <td>{t.nature_of_work}</td>
                        <td>{t.assignee_name || '—'}</td>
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
            ) : (
              <div className="small muted">No tasks assigned yet. Click "Assign work" to start.</div>
            )}
          </section>

          {detail.messages.length > 0 && (
            <>
              <hr className="sep" />
              <section className="stack-sm">
                <h3>Inbound messages</h3>
                <ul className="timeline">
                  {detail.messages.map((m) => (
                    <li key={m.id}>
                      <time>{fmtDateTime(m.received_at)}</time>
                      <div>
                        <div className="row">
                          <StatusPill value={m.channel} />
                          <span className="small mono">{m.sender}</span>
                        </div>
                        {m.subject && <div style={{ fontWeight: 500, marginTop: 4 }}>{m.subject}</div>}
                        {m.body && <pre className="msg" style={{ marginTop: 4 }}>{m.body}</pre>}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}

          <hr className="sep" />

          {/* Dated follow-ups */}
          <section className="stack-sm">
            <h3>Follow-up log</h3>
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
                placeholder="Log a call or follow-up…"
              />
              <button type="submit" className="btn sm" disabled={!followupNote.trim() || followupMut.isPending}>
                Add
              </button>
            </form>
            <ul className="timeline">
              {detail.followups.map((f) => (
                <li key={f.id}>
                  <time>{fmtDate(f.at)}</time>
                  <div>
                    <div>{f.note}</div>
                    <div className="small muted">{f.user_name || 'System'}</div>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <hr className="sep" />

          <section className="stack-sm">
            <h3>Lead history</h3>
            <ul className="timeline">
              {detail.history.map((h) => (
                <li key={h.id}>
                  <time>{fmtDateTime(h.at)}</time>
                  <div>
                    <strong>{h.field}</strong>: {h.old_value ? `${h.old_value} → ` : ''}
                    {h.new_value ?? '—'}
                    {(h.note || h.user_name) && (
                      <div className="small muted">
                        {h.user_name || 'System'}
                        {h.note ? ` · ${h.note}` : ''}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </Drawer>
  );
}

function AssignLeadModal({
  open,
  lead,
  onClose,
  onDone,
}: {
  open: boolean;
  lead: LeadRecord | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { meta, user } = useAuth();
  const [taskTypeId, setTaskTypeId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [reportingToId, setReportingToId] = useState('');
  const [status, setStatus] = useState('Pending');
  const [dueDate, setDueDate] = useState('');
  const [docsDate, setDocsDate] = useState('');
  const [advancePaid, setAdvancePaid] = useState(false);
  const [advanceAmount, setAdvanceAmount] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (!open) return;
    setTaskTypeId('');
    setAssigneeId(lead?.assignee_id ? String(lead.assignee_id) : user ? String(user.id) : '');
    setReportingToId('');
    setStatus('Pending');
    setDueDate('');
    setDocsDate('');
    setAdvancePaid(false);
    setAdvanceAmount('');
    setFeeAmount('');
    setDescription('');
  }, [open, lead, user]);

  const mut = useMutation({
    mutationFn: () =>
      api(`/leads/${lead!.id}/assign`, {
        method: 'POST',
        body: {
          task_type_id: taskTypeId ? Number(taskTypeId) : null,
          assignee_id: Number(assigneeId),
          reporting_to_id: reportingToId ? Number(reportingToId) : null,
          status,
          due_date: dueDate || null,
          docs_received_date: docsDate || null,
          advance_paid: advancePaid,
          advance_amount: advancePaid && advanceAmount ? Number(advanceAmount) : null,
          fee_amount: feeAmount ? Number(feeAmount) : null,
          description: description || null,
        },
      }),
    onSuccess: (res: any) => {
      toast.success(`Assigned task ${res.task.reference_no}`);
      onDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!lead) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Assign work · ${lead.name} (${lead.lead_code})`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={mut.isPending || !taskTypeId || !assigneeId}
            onClick={() => mut.mutate()}
          >
            {mut.isPending ? 'Assigning…' : 'Assign task'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g2">
          <div className="field">
            <label className="req">Nature of service</label>
            <select className="input" value={taskTypeId} onChange={(e) => setTaskTypeId(e.target.value)}>
              <option value="">Select service…</option>
              {(meta?.taskTypes || [])
                .filter((t) => t.active)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.category} · {t.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field">
            <label className="req">Status</label>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              {(meta?.taskStatuses || []).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid g2">
          <div className="field">
            <label className="req">Assignee</label>
            <select className="input" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">Select staff…</option>
              {(meta?.users || [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="field">
            <label>Reporting to</label>
            <select className="input" value={reportingToId} onChange={(e) => setReportingToId(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="grid g3">
          <div className="field">
            <label>Due date</label>
            <input className="input mono" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Docs received date</label>
            <input className="input mono" type="date" value={docsDate} onChange={(e) => setDocsDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Fee (₹)</label>
            <input className="input mono" type="number" value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} />
          </div>
        </div>
        <div className="row wrap">
          <label className="check">
            <input type="checkbox" checked={advancePaid} onChange={(e) => setAdvancePaid(e.target.checked)} />
            <span>Advance paid</span>
          </label>
          {advancePaid && (
            <input
              className="input sm mono"
              style={{ width: 160 }}
              type="number"
              placeholder="Advance amount ₹"
              value={advanceAmount}
              onChange={(e) => setAdvanceAmount(e.target.value)}
            />
          )}
        </div>
        <div className="field">
          <label>Brief description</label>
          <textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

function ConvertLeadModal({
  open,
  lead,
  onClose,
  onDone,
}: {
  open: boolean;
  lead: LeadRecord | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { meta } = useAuth();
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [existingClientId, setExistingClientId] = useState('');
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('Private Limited');
  const [incDate, setIncDate] = useState('');
  const [cin, setCin] = useState('');
  const [pan, setPan] = useState('');
  const [gstReg, setGstReg] = useState(false);
  const [gstin, setGstin] = useState('');
  const [gstDate, setGstDate] = useState('');
  const [address, setAddress] = useState('');
  const [activity, setActivity] = useState('');
  const [moveTasks, setMoveTasks] = useState(true);

  const clientsQ = useQuery({
    queryKey: ['clients', 'picker'],
    queryFn: () => api<{ rows: ClientListRow[] }>('/clients'),
    enabled: open && mode === 'existing',
  });

  useEffect(() => {
    if (!open || !lead) return;
    setMode('new');
    setExistingClientId('');
    setName('');
    setEntityType('Private Limited');
    setIncDate('');
    setCin('');
    setPan('');
    setGstReg(false);
    setGstin('');
    setGstDate('');
    setAddress('');
    setActivity('');
    setMoveTasks(true);
  }, [open, lead]);

  const mut = useMutation({
    mutationFn: () =>
      api<{ client_id: number }>(`/leads/${lead!.id}/convert`, {
        method: 'POST',
        body:
          mode === 'existing'
            ? { existing_client_id: Number(existingClientId), move_tasks: moveTasks }
            : {
                name,
                entity_type: entityType,
                incorporation_date: incDate || null,
                cin: cin || null,
                pan: pan || null,
                gst_registered: gstReg,
                gstin: gstReg ? gstin : null,
                gst_reg_date: gstReg ? gstDate : null,
                registered_address: address || null,
                nature_of_activity: activity || null,
                move_tasks: moveTasks,
              },
      }),
    onSuccess: () => {
      toast.success(`Linked to entity — lead code ${lead?.lead_code} preserved`);
      onDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!lead) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Link / Convert lead · ${lead.lead_code}`}
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={mut.isPending || (mode === 'new' ? !name.trim() : !existingClientId)}
            onClick={() => mut.mutate()}
          >
            {mut.isPending ? 'Linking…' : 'Link to entity'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="callout">
          New entities linked from this lead permanently keep the originating lead code <strong className="mono">{lead.lead_code}</strong>. You can link multiple entities if one enquiry results in several registrations.
        </div>

        <div className="seg">
          <button type="button" aria-pressed={mode === 'new'} onClick={() => setMode('new')}>
            Register new entity
          </button>
          <button type="button" aria-pressed={mode === 'existing'} onClick={() => setMode('existing')}>
            Link existing client
          </button>
        </div>

        {mode === 'existing' ? (
          <div className="field">
            <label className="req">Existing client</label>
            <select className="input" value={existingClientId} onChange={(e) => setExistingClientId(e.target.value)}>
              <option value="">Select client…</option>
              {(clientsQ.data?.rows || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.lead_code})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <>
            <div className="grid g2">
              <div className="field">
                <label className="req">Entity name</label>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Tech Private Limited" />
              </div>
              <div className="field">
                <label className="req">Entity type</label>
                <select className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
                  {(meta?.entityTypes || []).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid g3">
              <div className="field">
                <label>Date of incorporation</label>
                <input className="input mono" type="date" value={incDate} onChange={(e) => setIncDate(e.target.value)} />
              </div>
              <div className="field">
                <label>CIN / LLPIN</label>
                <input className="input mono" value={cin} onChange={(e) => setCin(e.target.value.toUpperCase())} />
              </div>
              <div className="field">
                <label>PAN</label>
                <input className="input mono" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} maxLength={10} />
              </div>
            </div>
            <div className="grid g2">
              <div className="field">
                <label>Nature of activity</label>
                <input className="input" value={activity} onChange={(e) => setActivity(e.target.value)} />
              </div>
              <div className="field">
                <label>Registered address</label>
                <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
            </div>
            <div className="panel" style={{ padding: 12 }}>
              <div className="stack-sm">
                <label className="check">
                  <input type="checkbox" checked={gstReg} onChange={(e) => setGstReg(e.target.checked)} />
                  <span>GST registered</span>
                </label>
                {gstReg && (
                  <div className="grid g2">
                    <div className="field">
                      <label className="req">GSTIN</label>
                      <input className="input mono" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} />
                    </div>
                    <div className="field">
                      <label className="req">Date of GST registration</label>
                      <input className="input mono" type="date" value={gstDate} onChange={(e) => setGstDate(e.target.value)} />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        <label className="check">
          <input type="checkbox" checked={moveTasks} onChange={(e) => setMoveTasks(e.target.checked)} />
          <span>Move open/prior individual tasks from this lead onto the entity</span>
        </label>
      </div>
    </Modal>
  );
}

function DropLeadModal({
  open,
  lead,
  onClose,
  onDone,
}: {
  open: boolean;
  lead: LeadRecord | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) setReason('');
  }, [open]);

  const mut = useMutation({
    mutationFn: () => api(`/leads/${lead!.id}`, { method: 'PATCH', body: { status: 'Dropped', drop_reason: reason } }),
    onSuccess: () => {
      toast.success('Lead marked as Dropped (code preserved)');
      onDone();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!lead) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Drop lead · ${lead.lead_code}`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn danger" disabled={mut.isPending || !reason.trim()} onClick={() => mut.mutate()}>
            Drop lead
          </button>
        </>
      }
    >
      <div className="field">
        <label className="req">Reason for dropping</label>
        <textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g., Client postponed incorporation" />
      </div>
    </Modal>
  );
}
