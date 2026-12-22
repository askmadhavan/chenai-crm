import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, Play, Plus, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import type { ChannelRecord, ReminderRecord, TemplateRecord } from '../lib/types';
import { EmptyState, ErrorBox, LoadingTable, Modal, PageHead, Pagination, StatusPill } from '../components/ui';
import { SendReminderModal, type SendReminderTarget } from '../components/SendReminderModal';

interface UpcomingResponse {
  due: { id: number; reference_no: string; nature_of_work: string; due_date: string; client_name: string; client_id: number | null; lead_id: number | null }[];
  docs: { id: number; reference_no: string; nature_of_work: string; client_name: string; client_id: number | null; lead_id: number | null; last_reminder: string | null }[];
  payments: { id: number; reference_no: string; nature_of_work: string; invoice_no: string | null; invoice_amount: number | null; client_name: string; client_id: number | null; lead_id: number | null; last_reminder: string | null }[];
  dsc: { id: number; name: string; dsc_expiry_date: string; client_name: string; client_id: number }[];
}

export function RemindersPage() {
  const { isAdmin, can, meta } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'upcoming' | 'log' | 'templates' | 'channels'>('upcoming');
  const [chFilter, setChFilter] = useState('');
  const [stFilter, setStFilter] = useState('');
  const [trFilter, setTrFilter] = useState('');
  const [logPage, setLogPage] = useState(1);
  const [logLimit, setLogLimit] = useState(50);
  const [remTarget, setRemTarget] = useState<SendReminderTarget | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [tplModal, setTplModal] = useState<TemplateRecord | 'new' | null>(null);

  useEffect(() => {
    setLogPage(1);
  }, [chFilter, stFilter, trFilter, logLimit]);

  const upcomingQ = useQuery({
    queryKey: ['reminders', 'upcoming'],
    queryFn: () => api<UpcomingResponse>('/reminders/upcoming'),
    enabled: can('send_reminders'),
  });

  const logQ = useQuery({
    queryKey: ['reminders', 'log', { channel: chFilter, status: stFilter, trigger: trFilter, page: logPage, limit: logLimit }],
    queryFn: () =>
      api<{ rows: ReminderRecord[]; total: number; page: number; limit: number; pages: number }>(
        `/reminders/log${qs({ channel: chFilter, status: stFilter, trigger: trFilter, page: logPage, limit: logLimit })}`,
      ),
  });

  const tplQ = useQuery({
    queryKey: ['reminders', 'templates'],
    queryFn: () => api<{ rows: TemplateRecord[] }>('/reminders/templates'),
  });

  const chQ = useQuery({
    queryKey: ['reminders', 'channels'],
    queryFn: () => api<{ rows: ChannelRecord[] }>('/reminders/channels'),
  });

  const runAutoMut = useMutation({
    mutationFn: () => api<{ sent: number }>('/reminders/run-auto', { method: 'POST', body: {} }),
    onSuccess: (res) => {
      toast.success(`Automated reminder check complete: ${res.sent} sent/logged`);
      qc.invalidateQueries({ queryKey: ['reminders'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pollMut = useMutation({
    mutationFn: () => api<{ results: any[] }>('/reminders/poll-email', { method: 'POST', body: {} }),
    onSuccess: (res) => {
      toast.success(`Polled ${res.results.length} email channel(s)`);
      qc.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delTplMut = useMutation({
    mutationFn: (id: number) => api(`/reminders/templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Template deactivated');
      qc.invalidateQueries({ queryKey: ['reminders', 'templates'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const u = upcomingQ.data;
  const upcomingTotal = (u?.due.length || 0) + (u?.docs.length || 0) + (u?.payments.length || 0) + (u?.dsc.length || 0);

  return (
    <div className="page stack">
      <PageHead
        title="Reminders"
        actions={
          <>
            {can('send_reminders') && (
              <button type="button" className="btn primary" onClick={() => setPickOpen(true)}>
                <Send size={14} strokeWidth={1.5} />
                <span>Send reminder</span>
              </button>
            )}
            {isAdmin && (
              <>
                <button type="button" className="btn" disabled={pollMut.isPending} onClick={() => pollMut.mutate()}>
                  <RefreshCw size={14} strokeWidth={1.5} />
                  <span>Poll email leads</span>
                </button>
                <button type="button" className="btn" disabled={runAutoMut.isPending} onClick={() => runAutoMut.mutate()}>
                  <Play size={14} strokeWidth={1.5} />
                  <span>Run auto reminders</span>
                </button>
              </>
            )}
          </>
        }
      />

      {meta?.messaging && (meta.messaging.mode !== 'live' || !meta.messaging.channels) && (
        <div className="msgbar warn" role="status">
          <strong>Reminders are not being delivered.</strong>
          <span>
            {meta.messaging.channels
              ? 'Messaging is in simulate mode, so reminders are only logged.'
              : 'No WhatsApp number or email ID is connected, so reminders are only logged.'}
          </span>
          {isAdmin && (
            <Link to="/settings" className="msgbar-link">
              Open Settings
            </Link>
          )}
        </div>
      )}

      <div className="panel">
        <div className="tabs" style={{ padding: '0 16px' }}>
          {can('send_reminders') && (
            <button type="button" aria-selected={tab === 'upcoming'} onClick={() => setTab('upcoming')}>
              Upcoming queue <span className="count">{upcomingTotal}</span>
            </button>
          )}
          <button type="button" aria-selected={tab === 'log'} onClick={() => setTab('log')}>
            Reminder log <span className="count">{logQ.data?.rows?.length ?? 0}</span>
          </button>
          <button type="button" aria-selected={tab === 'templates'} onClick={() => setTab('templates')}>
            Message templates <span className="count">{tplQ.data?.rows?.length ?? 0}</span>
          </button>
          <button type="button" aria-selected={tab === 'channels'} onClick={() => setTab('channels')}>
            Configured accounts <span className="count">{chQ.data?.rows?.length ?? 0}</span>
          </button>
        </div>

        {tab === 'upcoming' && can('send_reminders') && (
          <div className="panel-body stack">
            {upcomingQ.error && <ErrorBox error={upcomingQ.error} onRetry={() => upcomingQ.refetch()} />}
            {upcomingQ.isLoading ? (
              <LoadingTable cols={4} rows={5} />
            ) : (
              <>
                <div className="grid g2">
                  <div className="panel">
                    <div className="panel-head">
                      <h3>Due within 14 days ({u?.due.length || 0})</h3>
                    </div>
                    {!u?.due.length ? (
                      <EmptyState title="No tasks due in next 14 days" />
                    ) : (
                      <table className="t dense">
                        <tbody>
                          {u.due.map((t) => (
                            <tr key={t.id}>
                              <td>
                                <div style={{ fontWeight: 500 }}>{t.client_name}</div>
                                <div className="small muted">
                                  <span className="mono">{t.reference_no}</span> · {t.nature_of_work}
                                </div>
                              </td>
                              <td className="nowrap tnum">{fmtDate(t.due_date)}</td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() =>
                                    setRemTarget({
                                      clientId: t.client_id,
                                      leadId: t.lead_id,
                                      taskId: t.id,
                                      clientName: t.client_name,
                                      defaultReminderType: 'Upcoming filing due date',
                                    })
                                  }
                                >
                                  <Send size={12} />
                                  <span>Remind</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="panel">
                    <div className="panel-head">
                      <h3>Pending documents ({u?.docs.length || 0})</h3>
                    </div>
                    {!u?.docs.length ? (
                      <EmptyState title="No tasks awaiting documents" />
                    ) : (
                      <table className="t dense">
                        <tbody>
                          {u.docs.map((t) => (
                            <tr key={t.id}>
                              <td>
                                <div style={{ fontWeight: 500 }}>{t.client_name}</div>
                                <div className="small muted">
                                  <span className="mono">{t.reference_no}</span> · {t.nature_of_work}
                                </div>
                                {t.last_reminder && (
                                  <div className="small faint">Last sent: {fmtDate(t.last_reminder)}</div>
                                )}
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() =>
                                    setRemTarget({
                                      clientId: t.client_id,
                                      leadId: t.lead_id,
                                      taskId: t.id,
                                      clientName: t.client_name,
                                      defaultReminderType: 'Pending documents',
                                    })
                                  }
                                >
                                  <Send size={12} />
                                  <span>Remind</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="panel">
                    <div className="panel-head">
                      <h3>Payment due ({u?.payments.length || 0})</h3>
                    </div>
                    {!u?.payments.length ? (
                      <EmptyState title="No pending invoice payments" />
                    ) : (
                      <table className="t dense">
                        <tbody>
                          {u.payments.map((t) => (
                            <tr key={t.id}>
                              <td>
                                <div style={{ fontWeight: 500 }}>{t.client_name}</div>
                                <div className="small muted">
                                  <span className="nowrap tnum">{t.invoice_no || t.reference_no}</span> · {fmtMoney(t.invoice_amount)}
                                </div>
                              </td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() =>
                                    setRemTarget({
                                      clientId: t.client_id,
                                      leadId: t.lead_id,
                                      taskId: t.id,
                                      clientName: t.client_name,
                                      defaultReminderType: 'Payment due',
                                    })
                                  }
                                >
                                  <Send size={12} />
                                  <span>Remind</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <div className="panel">
                    <div className="panel-head">
                      <h3>DSC expiring within 60 days ({u?.dsc.length || 0})</h3>
                    </div>
                    {!u?.dsc.length ? (
                      <EmptyState title="No DSCs expiring soon" />
                    ) : (
                      <table className="t dense">
                        <tbody>
                          {u.dsc.map((d) => (
                            <tr key={d.id}>
                              <td>
                                <div style={{ fontWeight: 500 }}>{d.name}</div>
                                <div className="small muted">{d.client_name}</div>
                              </td>
                              <td className="nowrap tnum">{fmtDate(d.dsc_expiry_date)}</td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() =>
                                    setRemTarget({
                                      clientId: d.client_id,
                                      clientName: d.client_name,
                                      defaultReminderType: 'DSC expiry',
                                    })
                                  }
                                >
                                  <Send size={12} />
                                  <span>Remind</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'log' && (
          <div>
            <div className="filters">
              <select className="input" value={chFilter} onChange={(e) => setChFilter(e.target.value)}>
                <option value="">All channels</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="email">Email</option>
              </select>
              <select className="input" value={stFilter} onChange={(e) => setStFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="sent">Sent</option>
                <option value="simulated">Simulated</option>
                <option value="failed">Failed</option>
              </select>
              <select className="input" value={trFilter} onChange={(e) => setTrFilter(e.target.value)}>
                <option value="">Manual & auto</option>
                <option value="manual">Manual</option>
                <option value="auto">Auto</option>
              </select>
            </div>
            {logQ.isLoading ? (
              <LoadingTable cols={6} rows={6} />
            ) : !logQ.data?.rows?.length ? (
              <EmptyState title="No reminders sent yet" />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Sent at</th>
                        <th>Client / Lead</th>
                        <th>Channel</th>
                        <th>Recipient</th>
                        <th>Type / Template</th>
                        <th>Status</th>
                        <th>Message</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logQ.data.rows.map((r) => (
                        <tr key={r.id}>
                          <td className="tnum nowrap">{fmtDateTime(r.sent_at)}</td>
                          <td>
                            <div className="cell-title" title={r.client_name || r.lead_name || undefined}>
                              {r.client_id ? (
                                <Link className="link" to={`/clients/${r.client_id}`}>
                                  {r.client_name}
                                </Link>
                              ) : (
                                <span>{r.lead_name || '—'}</span>
                              )}
                            </div>
                            {r.lead_code && <div className="cell-sub mono">{r.lead_code}</div>}
                          </td>
                          <td>
                            <StatusPill value={r.channel} />
                            <div className="cell-sub">{r.channel_label || r.trigger}</div>
                          </td>
                          <td className="mono">{r.recipient}</td>
                          <td className="nowrap">{r.template_name || r.reminder_type || '—'}</td>
                          <td>
                            <StatusPill value={r.status} />
                            {r.error && (
                              <div className="cell-sub" style={{ color: 'var(--bad)' }} title={r.error}>
                                {r.error}
                              </div>
                            )}
                          </td>
                          <td>
                            <div className="cell-clip small" title={r.body}>
                              {r.body}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={logPage}
                  limit={logLimit}
                  total={logQ.data.total ?? logQ.data.rows.length}
                  pages={logQ.data.pages ?? 1}
                  onPage={setLogPage}
                  onLimit={setLogLimit}
                />
              </>
            )}
          </div>
        )}

        {tab === 'templates' && (
          <div>
            <div className="filters">
              <div className="spacer" />
              {isAdmin && (
                <button type="button" className="btn primary sm" onClick={() => setTplModal('new')}>
                  <Plus size={14} />
                  <span>New template</span>
                </button>
              )}
            </div>
            {tplQ.isLoading ? (
              <LoadingTable cols={5} rows={6} />
            ) : (
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Type</th>
                      <th>Channel</th>
                      <th>Message</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(tplQ.data?.rows || []).map((t) => (
                      <tr key={t.id}>
                        <td style={{ fontWeight: 500 }}>{t.name}</td>
                        <td>{t.reminder_type}</td>
                        <td>
                          <StatusPill value={t.channel} />
                        </td>
                        <td className="wrap small">
                          {t.subject && <div style={{ fontWeight: 500 }}>Subj: {t.subject}</div>}
                          <div className="muted">{t.body}</div>
                        </td>
                        <td>
                          <StatusPill value={t.active ? 'Active' : 'Left'} />
                        </td>
                        <td>
                          {isAdmin && (
                            <div className="row">
                              <button type="button" className="btn ghost sm" onClick={() => setTplModal(t)}>
                                Edit
                              </button>
                              {t.active ? (
                                <button type="button" className="btn ghost sm danger" onClick={() => delTplMut.mutate(t.id)}>
                                  Disable
                                </button>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'channels' && (
          <div className="panel-body stack-sm">
            <div className="row">
              <span className="small muted">Multiple WhatsApp numbers and email IDs configured for reminders and lead capture.</span>
              <div className="spacer" />
              {isAdmin && (
                <Link className="btn sm" to="/settings">
                  <Mail size={13} />
                  <span>Manage channels in Settings</span>
                </Link>
              )}
            </div>
            {!chQ.data?.rows?.length ? (
              <EmptyState title="No live channels configured" desc="Reminders run in simulated mode until an admin adds WhatsApp Cloud API or SMTP email accounts in Settings." />
            ) : (
              <table className="t dense">
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Label</th>
                    <th>Number / Email ID</th>
                    <th>Send reminders</th>
                    <th>Capture leads</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {chQ.data.rows.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <StatusPill value={c.kind} />
                      </td>
                      <td style={{ fontWeight: 500 }}>{c.label}</td>
                      <td className="mono">{c.address}</td>
                      <td>{c.send_reminders ? 'Yes' : 'No'}</td>
                      <td>{c.capture_leads ? 'Yes' : 'No'}</td>
                      <td>
                        <StatusPill value={c.active ? 'Active' : 'Left'} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      <SendReminderModal target={remTarget} onClose={() => setRemTarget(null)} />
      <PickRecipientModal
        open={pickOpen}
        onClose={() => setPickOpen(false)}
        onSelect={(target) => {
          setPickOpen(false);
          setRemTarget(target);
        }}
      />
      <TemplateModal
        tpl={tplModal}
        onClose={() => setTplModal(null)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['reminders', 'templates'] })}
      />
    </div>
  );
}

function PickRecipientModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (t: SendReminderTarget) => void;
}) {
  const [kind, setKind] = useState<'client' | 'lead'>('client');
  const [selectedId, setSelectedId] = useState('');

  const clientsQ = useQuery({
    queryKey: ['clients', 'picker'],
    queryFn: () => api<{ rows: { id: number; name: string; lead_code: string }[] }>('/clients'),
    enabled: open && kind === 'client',
    staleTime: 60_000,
  });
  const leadsQ = useQuery({
    queryKey: ['leads', 'picker'],
    queryFn: () => api<{ rows: { id: number; name: string; lead_code: string }[] }>('/leads'),
    enabled: open && kind === 'lead',
    staleTime: 60_000,
  });

  useEffect(() => {
    if (open) setSelectedId('');
  }, [open, kind]);

  const list = kind === 'client' ? clientsQ.data?.rows || [] : leadsQ.data?.rows || [];
  const chosen = list.find((x) => String(x.id) === selectedId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Choose client or lead"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!chosen}
            onClick={() => {
              if (!chosen) return;
              onSelect(
                kind === 'client'
                  ? { clientId: chosen.id, clientName: chosen.name, leadCode: chosen.lead_code }
                  : { leadId: chosen.id, clientName: chosen.name, leadCode: chosen.lead_code },
              );
            }}
          >
            Continue to message
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="seg">
          <button type="button" aria-pressed={kind === 'client'} onClick={() => setKind('client')}>
            Client entity
          </button>
          <button type="button" aria-pressed={kind === 'lead'} onClick={() => setKind('lead')}>
            Individual lead
          </button>
        </div>
        <div className="field">
          <label className="req">{kind === 'client' ? 'Select client' : 'Select lead'}</label>
          <select className="input" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            <option value="">Select…</option>
            {list.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.lead_code})
              </option>
            ))}
          </select>
        </div>
      </div>
    </Modal>
  );
}

function TemplateModal({
  tpl,
  onClose,
  onSaved,
}: {
  tpl: TemplateRecord | 'new' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { meta } = useAuth();
  const isNew = tpl === 'new';
  const t = tpl && tpl !== 'new' ? tpl : null;

  const [name, setName] = useState('');
  const [reminderType, setReminderType] = useState('Pending documents');
  const [channel, setChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [waName, setWaName] = useState('');
  const [active, setActive] = useState(true);

  useEffect(() => {
    if (!tpl) return;
    setName(t?.name || '');
    setReminderType(t?.reminder_type || 'Pending documents');
    setChannel(t?.channel || 'whatsapp');
    setSubject(t?.subject || '');
    setBody(t?.body || '');
    setWaName(t?.wa_template_name || '');
    setActive(t ? !!t.active : true);
  }, [tpl, t]);

  const mut = useMutation({
    mutationFn: () => {
      const payload = {
        name,
        reminder_type: reminderType,
        channel,
        subject: channel === 'email' ? subject : null,
        body,
        wa_template_name: channel === 'whatsapp' && waName ? waName : null,
        active,
      };
      return isNew
        ? api('/reminders/templates', { method: 'POST', body: payload })
        : api(`/reminders/templates/${t!.id}`, { method: 'PATCH', body: payload });
    },
    onSuccess: () => {
      toast.success(isNew ? 'Template created' : 'Template updated');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!tpl) return null;
  return (
    <Modal
      open={!!tpl}
      onClose={onClose}
      title={isNew ? 'New reminder template' : `Edit template · ${t!.name}`}
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim() || !body.trim()} onClick={() => mut.mutate()}>
            Save template
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g3">
          <div className="field">
            <label className="req">Template name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label className="req">Reminder type</label>
            <select className="input" value={reminderType} onChange={(e) => setReminderType(e.target.value)}>
              {(meta?.reminderTypes || []).map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="req">Channel</label>
            <select className="input" value={channel} onChange={(e) => setChannel(e.target.value as any)}>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
            </select>
          </div>
        </div>
        {channel === 'email' ? (
          <div className="field">
            <label>Subject</label>
            <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
        ) : (
          <div className="field">
            <label>Approved Meta WhatsApp template name (optional)</label>
            <input className="input mono" value={waName} onChange={(e) => setWaName(e.target.value)} placeholder="Leave blank for session text messages" />
          </div>
        )}
        <div className="field">
          <label className="req">Message body</label>
          <textarea className="input" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="row wrap" style={{ gap: 4 }}>
            <span className="small muted">Insert variable:</span>
            {(meta?.templateVariables || []).map((v) => (
              <button
                key={v}
                type="button"
                className="btn ghost sm mono"
                style={{ height: 22, padding: '0 6px', fontSize: 11.5 }}
                onClick={() => setBody((b) => b + `{{${v}}}`)}
              >
                {`{{${v}}}`}
              </button>
            ))}
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>Active</span>
        </label>
      </div>
    </Modal>
  );
}
