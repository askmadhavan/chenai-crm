import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime } from '../lib/format';
import type { ChannelRecord } from '../lib/types';
import { ErrorBox, LoadingTable, Modal, PageHead, StatusPill } from '../components/ui';
import { CustomFieldsSettings } from '../components/Extras';
import { IntegrationsSettings, OnlinePaymentsSettings } from '../components/Platform';

interface SettingsResponse {
  firm_name: string;
  tracker_fy: string;
  lead_code_format: { prefix: string; reset: 'continuous' | 'monthly' | 'yearly'; digits: number };
  messaging_mode: 'simulate' | 'live';
  auto_reminders: {
    enabled: boolean;
    channels: ('whatsapp' | 'email')[];
    due_days_before: number[];
    docs_every_days: number;
    payment_every_days: number;
    dsc_expiry_days_before: number;
    run_hour: number;
  };
  auto_reminders_last_run: string | null;
  inbound_email_key: string;
  whatsapp_verify_token: string;
}

export function SettingsPage() {
  const [testCh, setTestCh] = useState<ChannelRecord | null>(null);
  const { meta, refreshMeta } = useAuth();
  const qc = useQueryClient();

  const q = useQuery({
    queryKey: ['settings'],
    queryFn: () => api<SettingsResponse>('/settings'),
  });
  const chQ = useQuery({
    queryKey: ['reminders', 'channels'],
    queryFn: () => api<{ rows: ChannelRecord[] }>('/reminders/channels'),
  });

  const [firmName, setFirmName] = useState('Earendil');
  const [trackerFy, setTrackerFy] = useState('');
  const [prefix, setPrefix] = useState('LD');
  const [reset, setReset] = useState<'continuous' | 'monthly' | 'yearly'>('continuous');
  const [digits, setDigits] = useState(4);
  const [msgMode, setMsgMode] = useState<'simulate' | 'live'>('simulate');
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoWa, setAutoWa] = useState(true);
  const [autoEmail, setAutoEmail] = useState(true);
  const [dueDays, setDueDays] = useState('7, 3, 1');
  const [docsDays, setDocsDays] = useState(3);
  const [payDays, setPayDays] = useState(7);
  const [dscDays, setDscDays] = useState(30);
  const [runHour, setRunHour] = useState(10);

  const [newRef, setNewRef] = useState('');
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeCat, setNewTypeCat] = useState('Other');
  const [channelModal, setChannelModal] = useState<ChannelRecord | 'new' | null>(null);

  useEffect(() => {
    const s = q.data;
    if (!s) return;
    setFirmName(s.firm_name || 'Earendil');
    setTrackerFy(s.tracker_fy || '');
    setPrefix(s.lead_code_format?.prefix || 'LD');
    setReset(s.lead_code_format?.reset || 'continuous');
    setDigits(s.lead_code_format?.digits || 4);
    setMsgMode(s.messaging_mode || 'simulate');
    setAutoEnabled(!!s.auto_reminders?.enabled);
    setAutoWa((s.auto_reminders?.channels || []).includes('whatsapp'));
    setAutoEmail((s.auto_reminders?.channels || []).includes('email'));
    setDueDays((s.auto_reminders?.due_days_before || [7, 3, 1]).join(', '));
    setDocsDays(s.auto_reminders?.docs_every_days || 3);
    setPayDays(s.auto_reminders?.payment_every_days || 7);
    setDscDays(s.auto_reminders?.dsc_expiry_days_before || 30);
    setRunHour(s.auto_reminders?.run_hour ?? 10);
  }, [q.data]);

  const saveMut = useMutation({
    mutationFn: () =>
      api('/settings', {
        method: 'PUT',
        body: {
          firm_name: firmName,
          tracker_fy: trackerFy,
          lead_code_format: { prefix: prefix.toUpperCase(), reset, digits: Number(digits) },
          messaging_mode: msgMode,
          auto_reminders: {
            enabled: autoEnabled,
            channels: [autoWa ? 'whatsapp' : null, autoEmail ? 'email' : null].filter(Boolean),
            due_days_before: dueDays
              .split(',')
              .map((s) => Number(s.trim()))
              .filter((n) => !Number.isNaN(n)),
            docs_every_days: Number(docsDays),
            payment_every_days: Number(payDays),
            dsc_expiry_days_before: Number(dscDays),
            run_hour: Number(runHour),
          },
        },
      }),
    onSuccess: async () => {
      toast.success('Settings saved');
      qc.invalidateQueries({ queryKey: ['settings'] });
      await refreshMeta();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addRefMut = useMutation({
    mutationFn: () => api('/referral-sources', { method: 'POST', body: { name: newRef } }),
    onSuccess: async () => {
      setNewRef('');
      toast.success('Referral source added');
      await refreshMeta();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleRefMut = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      api(`/referral-sources/${id}`, { method: 'PATCH', body: { active } }),
    onSuccess: () => refreshMeta(),
  });

  const addTypeMut = useMutation({
    mutationFn: () => api('/task-types', { method: 'POST', body: { name: newTypeName, category: newTypeCat } }),
    onSuccess: async () => {
      setNewTypeName('');
      toast.success('Nature of work added');
      await refreshMeta();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="page stack">
      <PageHead
        title="Settings & channels"
        actions={
          <button type="button" className="btn primary" disabled={saveMut.isPending} onClick={() => saveMut.mutate()}>
            {saveMut.isPending ? 'Saving…' : 'Save settings'}
          </button>
        }
      />

      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading ? (
        <LoadingTable cols={3} rows={6} />
      ) : (
        <div className="stack">
          <div className="grid g2">
            {/* General & Lead Code */}
            <div className="panel">
              <div className="panel-head">
                <h2>Firm & lead code format</h2>
              </div>
              <div className="panel-body stack-sm">
                <div className="grid g2">
                  <div className="field">
                    <label>Firm name</label>
                    <input className="input" value={firmName} onChange={(e) => setFirmName(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Default Compliance Tracker FY</label>
                    <select className="input mono" value={trackerFy} onChange={(e) => setTrackerFy(e.target.value)}>
                      {(meta?.fyList || []).map((f) => (
                        <option key={f} value={f}>
                          FY {f}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid g3">
                  <div className="field">
                    <label>Lead prefix</label>
                    <input className="input mono" maxLength={5} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
                  </div>
                  <div className="field">
                    <label>Serial reset</label>
                    <select className="input" value={reset} onChange={(e) => setReset(e.target.value as any)}>
                      <option value="continuous">Continuous</option>
                      <option value="yearly">Yearly (FY)</option>
                      <option value="monthly">Monthly</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Serial digits</label>
                    <input className="input mono" type="number" min={3} max={6} value={digits} onChange={(e) => setDigits(Number(e.target.value))} />
                  </div>
                </div>
                <div className="field">
                  <label>Messaging delivery mode</label>
                  <div className="seg">
                    <button type="button" aria-pressed={msgMode === 'simulate'} onClick={() => setMsgMode('simulate')}>
                      Simulate (log only)
                    </button>
                    <button type="button" aria-pressed={msgMode === 'live'} onClick={() => setMsgMode('live')}>
                      Live delivery
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Automated Reminders */}
            <div className="panel">
              <div className="panel-head">
                <h2>Automated reminder schedule</h2>
                <div className="spacer" />
                {q.data?.auto_reminders_last_run && (
                  <span className="small muted">Last run: {fmtDateTime(q.data.auto_reminders_last_run)}</span>
                )}
              </div>
              <div className="panel-body stack-sm">
                <div className="row wrap" style={{ gap: 16 }}>
                  <label className="check">
                    <input type="checkbox" checked={autoEnabled} onChange={(e) => setAutoEnabled(e.target.checked)} />
                    <span>Enable daily automatic reminders</span>
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={autoWa} onChange={(e) => setAutoWa(e.target.checked)} />
                    <span>WhatsApp</span>
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={autoEmail} onChange={(e) => setAutoEmail(e.target.checked)} />
                    <span>Email</span>
                  </label>
                </div>
                <div className="grid g2">
                  <div className="field">
                    <label>Days before due date (comma-separated)</label>
                    <input className="input mono" value={dueDays} onChange={(e) => setDueDays(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Daily run hour (0–23)</label>
                    <input className="input mono" type="number" min={0} max={23} value={runHour} onChange={(e) => setRunHour(Number(e.target.value))} />
                  </div>
                </div>
                <div className="grid g3">
                  <div className="field">
                    <label>Pending docs every (days)</label>
                    <input className="input mono" type="number" min={1} value={docsDays} onChange={(e) => setDocsDays(Number(e.target.value))} />
                  </div>
                  <div className="field">
                    <label>Payment due every (days)</label>
                    <input className="input mono" type="number" min={1} value={payDays} onChange={(e) => setPayDays(Number(e.target.value))} />
                  </div>
                  <div className="field">
                    <label>DSC expiry notice (days)</label>
                    <input className="input mono" type="number" min={1} value={dscDays} onChange={(e) => setDscDays(Number(e.target.value))} />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <InvoicingSettingsPanel />
          <SecuritySettingsPanel />
          <CustomFieldsSettings />
          <OnlinePaymentsSettings />
          <IntegrationsSettings />

          {/* Channels & Webhooks */}
          <div className="panel">
            <div className="panel-head">
              <h2>WhatsApp numbers & email IDs</h2>
              <div className="spacer" />
              <button type="button" className="btn sm primary" onClick={() => setChannelModal('new')}>
                <Plus size={14} />
                <span>Add channel</span>
              </button>
            </div>
            <div className="panel-body stack-sm">
              <div className="callout">
                <div>
                  <strong>Inbound webhooks for automatic lead capture:</strong>
                </div>
                <div className="small mono" style={{ marginTop: 4 }}>
                  WhatsApp Cloud API webhook: {window.location.origin}/api/webhooks/whatsapp · Verify token: {q.data?.whatsapp_verify_token}
                </div>
                <div className="small mono">
                  Inbound Email webhook: {window.location.origin}/api/webhooks/email?key={q.data?.inbound_email_key}
                </div>
              </div>
              {chQ.data?.rows?.length ? (
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>Kind</th>
                      <th>Label</th>
                      <th>Address / Phone</th>
                      <th>Capture leads</th>
                      <th>Send reminders</th>
                      <th>Status</th>
                      <th></th>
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
                        <td>{c.capture_leads ? 'Yes' : 'No'}</td>
                        <td>{c.send_reminders ? 'Yes' : 'No'}</td>
                        <td>
                          <StatusPill value={c.active ? 'Active' : 'Left'} />
                        </td>
                        <td>
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                            <button type="button" className="btn ghost sm" onClick={() => setTestCh(c)}>
                              Test connection
                            </button>
                            <button type="button" className="btn ghost sm" onClick={() => setChannelModal(c)}>
                              Edit
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="small muted">No channels added yet. Add a WhatsApp Business number or SMTP/IMAP email account.</div>
              )}
            </div>
          </div>

          <div className="grid g2">
            {/* Referral Sources */}
            <div className="panel">
              <div className="panel-head">
                <h2>Referred by options (customisable)</h2>
              </div>
              <div className="panel-body stack-sm">
                <form
                  className="row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newRef.trim()) addRefMut.mutate();
                  }}
                >
                  <input className="input" value={newRef} onChange={(e) => setNewRef(e.target.value)} placeholder="Add referral source…" />
                  <button type="submit" className="btn sm" disabled={!newRef.trim() || addRefMut.isPending}>
                    Add
                  </button>
                </form>
                <table className="t dense">
                  <tbody>
                    {(meta?.referralSources || []).map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() => toggleRefMut.mutate({ id: r.id, active: !r.active })}
                          >
                            {r.active ? 'Disable' : 'Enable'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Nature of Work Catalogue */}
            <div className="panel">
              <div className="panel-head">
                <h2>Nature of work catalogue ({meta?.taskTypes.length || 0})</h2>
              </div>
              <div className="panel-body stack-sm">
                <form
                  className="row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newTypeName.trim()) addTypeMut.mutate();
                  }}
                >
                  <input className="input" value={newTypeName} onChange={(e) => setNewTypeName(e.target.value)} placeholder="Add service / nature of work…" />
                  <select className="input" style={{ width: 150 }} value={newTypeCat} onChange={(e) => setNewTypeCat(e.target.value)}>
                    <option value="Registration">Registration</option>
                    <option value="ROC">ROC</option>
                    <option value="GST">GST</option>
                    <option value="Accounts">Accounts</option>
                    <option value="Income tax">Income tax</option>
                    <option value="Annual compliance">Annual compliance</option>
                    <option value="Other">Other</option>
                  </select>
                  <button type="submit" className="btn sm" disabled={!newTypeName.trim() || addTypeMut.isPending}>
                    Add
                  </button>
                </form>
                <div style={{ maxHeight: 280, overflowY: 'auto' }}>
                  <table className="t dense">
                    <tbody>
                      {(meta?.taskTypes || []).map((t) => (
                        <tr key={t.id}>
                          <td>{t.name}</td>
                          <td className="small muted">{t.category}</td>
                          <td>
                            {t.auto_kind && (
                              <span className="pill info" style={{ fontSize: 11 }}>
                                auto → {t.auto_kind}:{t.auto_target}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {testCh && <ChannelTestModal channel={testCh} onClose={() => setTestCh(null)} />}
      <ChannelModal
        target={channelModal}
        onClose={() => setChannelModal(null)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['reminders', 'channels'] })}
      />
    </div>
  );
}

function ChannelModal({
  target,
  onClose,
  onSaved,
}: {
  target: ChannelRecord | 'new' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = target === 'new';
  const c = target && target !== 'new' ? target : null;

  const [kind, setKind] = useState<'whatsapp' | 'email'>('whatsapp');
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [capture, setCapture] = useState(true);
  const [send, setSend] = useState(true);
  const [active, setActive] = useState(true);

  // WhatsApp config
  const [phoneId, setPhoneId] = useState('');
  const [waToken, setWaToken] = useState('');
  const [appSecret, setAppSecret] = useState('');

  // Email config
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState('993');
  const [imapUser, setImapUser] = useState('');
  const [imapPass, setImapPass] = useState('');

  useEffect(() => {
    if (!target) return;
    setKind(c?.kind || 'whatsapp');
    setLabel(c?.label || '');
    setAddress(c?.address || '');
    setCapture(c ? !!c.capture_leads : true);
    setSend(c ? !!c.send_reminders : true);
    setActive(c ? !!c.active : true);
    const cfg = (c?.config || {}) as Record<string, any>;
    setPhoneId(cfg.phone_number_id || '');
    setWaToken(cfg.access_token || '');
    setAppSecret(cfg.app_secret || '');
    setSmtpHost(cfg.smtp_host || '');
    setSmtpPort(String(cfg.smtp_port || 587));
    setSmtpUser(cfg.smtp_user || '');
    setSmtpPass(cfg.smtp_pass || '');
    setImapHost(cfg.imap_host || '');
    setImapPort(String(cfg.imap_port || 993));
    setImapUser(cfg.imap_user || '');
    setImapPass(cfg.imap_pass || '');
  }, [target, c]);

  const mut = useMutation({
    mutationFn: () => {
      const config =
        kind === 'whatsapp'
          ? { phone_number_id: phoneId, access_token: waToken, app_secret: appSecret }
          : {
              smtp_host: smtpHost,
              smtp_port: Number(smtpPort),
              smtp_user: smtpUser,
              smtp_pass: smtpPass,
              imap_host: imapHost,
              imap_port: Number(imapPort),
              imap_user: imapUser,
              imap_pass: imapPass,
            };
      const body = { kind, label, address, capture_leads: capture, send_reminders: send, active, config };
      return isNew ? api('/reminders/channels', { method: 'POST', body }) : api(`/reminders/channels/${c!.id}`, { method: 'PATCH', body });
    },
    onSuccess: () => {
      toast.success(isNew ? 'Channel added' : 'Channel updated');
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
      title={isNew ? 'Add WhatsApp / Email channel' : `Edit channel · ${c!.label}`}
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !label.trim() || !address.trim()} onClick={() => mut.mutate()}>
            Save channel
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g3">
          <div className="field">
            <label>Kind</label>
            <select className="input" disabled={!isNew} value={kind} onChange={(e) => setKind(e.target.value as any)}>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
            </select>
          </div>
          <div className="field">
            <label className="req">Label</label>
            <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Main Desk / Billing" />
          </div>
          <div className="field">
            <label className="req">{kind === 'whatsapp' ? 'Phone number' : 'Email address'}</label>
            <input className="input mono" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>

        <div className="row wrap" style={{ gap: 16 }}>
          <label className="check">
            <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />
            <span>Use for sending reminders</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={capture} onChange={(e) => setCapture(e.target.checked)} />
            <span>Capture inbound leads</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>Active</span>
          </label>
        </div>

        {kind === 'whatsapp' ? (
          <div className="grid g3">
            <div className="field">
              <label>Meta Phone Number ID</label>
              <input className="input mono" value={phoneId} onChange={(e) => setPhoneId(e.target.value)} />
            </div>
            <div className="field">
              <label>Access token</label>
              <input className="input mono" type="password" value={waToken} onChange={(e) => setWaToken(e.target.value)} />
            </div>
            <div className="field">
              <label>App secret</label>
              <input className="input mono" type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} />
            </div>
          </div>
        ) : (
          <div className="stack-sm">
            <div className="grid g4">
              <div className="field">
                <label>SMTP host</label>
                <input className="input mono" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
              </div>
              <div className="field">
                <label>SMTP port</label>
                <input className="input mono" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
              </div>
              <div className="field">
                <label>SMTP user</label>
                <input className="input mono" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} />
              </div>
              <div className="field">
                <label>SMTP password</label>
                <input className="input mono" type="password" value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} />
              </div>
            </div>
            <div className="grid g4">
              <div className="field">
                <label>IMAP host</label>
                <input className="input mono" value={imapHost} onChange={(e) => setImapHost(e.target.value)} />
              </div>
              <div className="field">
                <label>IMAP port</label>
                <input className="input mono" value={imapPort} onChange={(e) => setImapPort(e.target.value)} />
              </div>
              <div className="field">
                <label>IMAP user</label>
                <input className="input mono" value={imapUser} onChange={(e) => setImapUser(e.target.value)} />
              </div>
              <div className="field">
                <label>IMAP password</label>
                <input className="input mono" type="password" value={imapPass} onChange={(e) => setImapPass(e.target.value)} />
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ChannelTestModal({ channel, onClose }: { channel: ChannelRecord; onClose: () => void }) {
  const [to, setTo] = useState('');
  const mut = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; steps: { step: string; ok: boolean; detail: string }[] }>(`/reminders/channels/${channel.id}/test`, {
        method: 'POST',
        body: { to: to.trim() || undefined },
      }),
    onError: (e: Error) => toast.error(e.message),
  });
  const isWa = channel.kind === 'whatsapp';
  return (
    <Modal
      open
      title={`Test connection · ${channel.label}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending} onClick={() => mut.mutate()}>
            {mut.isPending ? 'Testing…' : to.trim() ? 'Check and send test' : 'Check credentials'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <p className="small muted">
          Logs in to {isWa ? 'the WhatsApp Cloud API' : 'the SMTP server (and IMAP, if lead capture is on)'} with the saved
          credentials. This always runs live, even while messaging is in simulate mode.
        </p>
        <div className="field">
          <label htmlFor="test-to">Send a test message to (optional)</label>
          <input
            id="test-to"
            className="input"
            inputMode={isWa ? 'tel' : 'email'}
            placeholder={isWa ? '98xxxxxxxx' : 'you@example.com'}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        {mut.data && (
          <ul className="stack-sm" style={{ listStyle: 'none', padding: 0, margin: 0 }} aria-live="polite">
            {mut.data.steps.map((st) => (
              <li key={st.step} className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                <StatusPill value={st.ok ? 'Passed' : 'Failed'} tone={st.ok ? 'good' : 'bad'} />
                <div>
                  <div style={{ fontWeight: 500 }}>{st.step}</div>
                  <div className="small muted" style={{ overflowWrap: 'anywhere' }}>
                    {st.detail}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- invoicing & security
interface BillingSettingsForm {
  gst_registered: boolean;
  legal_name: string; gstin: string; pan: string; state_code: string; address: string; email: string; phone: string;
  bank_name: string; account_name: string; account_no: string; ifsc: string; upi_id: string;
  invoice_prefix: string; receipt_prefix: string; default_sac: string; default_gst_rate: number; payment_terms_days: number; footer_note: string;
}

function InvoicingSettingsPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['billing', 'settings'], queryFn: () => api<BillingSettingsForm>('/billing/settings') });
  const meta = useQuery({ queryKey: ['billing', 'meta'], queryFn: () => api<{ states: { code: string; name: string }[]; gstRates: number[] }>('/billing/meta') });
  const [f, setF] = useState<BillingSettingsForm | null>(null);
  useEffect(() => { if (q.data) setF(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api('/billing/settings', { method: 'PUT', body: f }),
    onSuccess: () => { toast.success('Invoicing settings saved'); qc.invalidateQueries({ queryKey: ['billing'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!f) return null;
  const set = (patch: Partial<BillingSettingsForm>) => setF({ ...f, ...patch });
  const text = (k: keyof BillingSettingsForm, label: string, opts: { mono?: boolean; max?: number; upper?: boolean; placeholder?: string } = {}) => (
    <div className="field">
      <label>{label}</label>
      <input
        className={`input${opts.mono ? ' mono' : ''}`}
        maxLength={opts.max}
        placeholder={opts.placeholder}
        value={String(f[k] ?? '')}
        onChange={(e) => set({ [k]: opts.upper ? e.target.value.toUpperCase() : e.target.value } as any)}
      />
    </div>
  );
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Invoicing: firm GST details, bank and numbering</h2>
        <div className="spacer" />
        <button type="button" className="btn sm primary" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : 'Save invoicing'}
        </button>
      </div>
      <div className="panel-body stack-sm">
        <label className="check">
          <input type="checkbox" checked={f.gst_registered} onChange={(e) => set({ gst_registered: e.target.checked })} />
          <span>Firm is registered under GST (tax invoices with CGST/SGST or IGST). Untick to issue bills of supply without tax.</span>
        </label>
        <div className="grid g3">
          {text('legal_name', 'Legal name on invoices', { max: 160 })}
          {f.gst_registered && text('gstin', 'Firm GSTIN', { mono: true, max: 15, upper: true, placeholder: '33ABCDE1234F1Z5' })}
          {text('pan', 'Firm PAN', { mono: true, max: 10, upper: true })}
        </div>
        <div className="grid g3">
          <div className="field span2">
            <label>Address</label>
            <textarea className="input" rows={2} maxLength={500} value={f.address} onChange={(e) => set({ address: e.target.value })} />
          </div>
          <div className="field">
            <label>State (for place of supply)</label>
            <select className="input" value={f.state_code} onChange={(e) => set({ state_code: e.target.value })}>
              {(meta.data?.states || []).map((s) => (
                <option key={s.code} value={s.code}>{s.code} · {s.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid g3">
          {text('email', 'Billing email', { max: 120 })}
          {text('phone', 'Phone', { max: 30 })}
          {text('upi_id', 'UPI ID (QR on invoices)', { mono: true, max: 80, placeholder: 'firm@okhdfcbank' })}
        </div>
        <div className="grid g4">
          {text('bank_name', 'Bank', { max: 80 })}
          {text('account_name', 'Account name', { max: 120 })}
          {text('account_no', 'Account number', { mono: true, max: 30 })}
          {text('ifsc', 'IFSC', { mono: true, max: 11, upper: true })}
        </div>
        <div className="grid g4">
          {text('invoice_prefix', 'Invoice prefix', { mono: true, max: 6, upper: true })}
          {text('receipt_prefix', 'Receipt prefix', { mono: true, max: 6, upper: true })}
          {text('default_sac', 'Default SAC', { mono: true, max: 8 })}
          <div className="field">
            <label>Default GST rate</label>
            <select className="input" value={f.default_gst_rate} onChange={(e) => set({ default_gst_rate: Number(e.target.value) })}>
              {(meta.data?.gstRates || [0, 5, 12, 18, 28]).map((r) => <option key={r} value={r}>{r}%</option>)}
            </select>
          </div>
        </div>
        <div className="grid g3">
          <div className="field">
            <label>Payment terms (days)</label>
            <input className="input" type="number" min={0} max={180} value={f.payment_terms_days} onChange={(e) => set({ payment_terms_days: Number(e.target.value) })} />
          </div>
          <div className="field span2">
            <label>Footer note</label>
            <input className="input" maxLength={300} value={f.footer_note} onChange={(e) => set({ footer_note: e.target.value })} />
          </div>
        </div>
        <p className="small muted">
          Numbers run per financial year, e.g. <span className="mono">{f.invoice_prefix}/26-27/0001</span>, and are never reused. Cancelled invoices keep their number.
        </p>
      </div>
    </div>
  );
}

function SecuritySettingsPanel() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<{ require_mfa?: boolean }>('/settings') });
  const save = useMutation({
    mutationFn: (require_mfa: boolean) => api('/settings', { method: 'PUT', body: { require_mfa } }),
    onSuccess: (_r, v) => { toast.success(v ? 'Two-step sign-in is now required for everyone' : 'Two-step sign-in is optional'); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const on = !!q.data?.require_mfa;
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Sign-in security</h2>
      </div>
      <div className="panel-body stack-sm">
        <label className="check">
          <input type="checkbox" checked={on} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked)} />
          <span>Require two-step sign-in (authenticator app) for every user</span>
        </label>
        <p className="small muted">
          Users without it are asked to set it up at their next sign-in and cannot open any page until they do.
          {!user?.mfa_enabled && ' Turn it on for your own account first (user menu → Two-step sign-in).'} If someone loses their phone, reset it from Users & rights.
        </p>
      </div>
    </div>
  );
}
