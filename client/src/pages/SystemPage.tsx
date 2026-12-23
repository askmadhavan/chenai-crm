import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Download, HardDriveDownload } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { EmptyState, ErrorBox, LoadingTable, Modal, PageHead, StatusPill } from '../components/ui';

interface System {
  health: { ok: boolean; db: string; uptime_s: number; version: string; node: string };
  errors: { fingerprint: string; message: string; path: string | null; count: number; last_at: string; first_at: string }[];
  errors_24h: number;
  webhooks: { pending: number; failed: number; sent_24h: number };
  jobs: { daily_last_run: string | null; auto_reminders_last_run: string | null; scheduler: string };
  storage: { database_bytes: number; documents_bytes: number; last_backup: { file: string; at: string } | null };
  counts: { clients: number; tasks: number; invoices: number; users: number; portal_users: number };
}
const mb = (b: number) => (b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const ago = (s: number) => (s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`);

export function SystemPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system'], queryFn: () => api<System>('/integrations/system'), refetchInterval: 60_000 });
  const [fp, setFp] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ['system', 'error', fp], queryFn: () => api<{ rows: { id: number; at: string; method: string; path: string; message: string; stack: string }[] }>(`/integrations/system/errors/${fp}`), enabled: !!fp });
  const clear = useMutation({ mutationFn: () => api('/integrations/system/errors', { method: 'DELETE' }), onSuccess: () => { toast.success('Error log cleared'); qc.invalidateQueries({ queryKey: ['system'] }); } });
  const s = q.data;
  const backupAgeDays = s?.storage.last_backup ? (Date.now() - Date.parse(s.storage.last_backup.at)) / 86400_000 : null;
  return (
    <div className="page stack">
      <PageHead title="System" />
      <GoLiveChecklist />
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {!s ? <LoadingTable cols={4} rows={6} /> : (
        <>
          <div className="kpis">
            <div className="kpi"><div className="v"><StatusPill value={s.health.ok ? 'Healthy' : 'Problem'} tone={s.health.ok ? 'good' : 'bad'} /></div><div className="k">Up {ago(s.health.uptime_s)} · Node {s.health.node}</div></div>
            <div className={`kpi${s.errors_24h ? ' alert' : ''}`}><div className="v">{s.errors_24h}</div><div className="k">Server errors, last 24 h</div></div>
            <div className={`kpi${s.webhooks.failed ? ' alert' : ''}`}><div className="v">{s.webhooks.failed}</div><div className="k">Failed webhooks · {s.webhooks.pending} retrying</div></div>
            <div className={`kpi${backupAgeDays === null || backupAgeDays > 2 ? ' alert' : ''}`}><div className="v" style={{ fontSize: 18 }}>{s.storage.last_backup ? fmtDateTime(s.storage.last_backup.at) : 'None found'}</div><div className="k">Last backup</div></div>
          </div>
          <div className="grid g2">
            <div className="panel"><div className="panel-head"><h2>Background jobs</h2></div>
              <dl className="dl panel-body">
                <div><dt>Scheduler</dt><dd>{s.jobs.scheduler}</dd></div>
                <div><dt>Daily jobs (retainers, digests, scheduled reports)</dt><dd>{s.jobs.daily_last_run ?? 'Not yet run'}</dd></div>
                <div><dt>Automatic reminders</dt><dd>{s.jobs.auto_reminders_last_run ? fmtDateTime(s.jobs.auto_reminders_last_run) : 'Not yet run'}</dd></div>
                <div><dt>Webhooks delivered, last 24 h</dt><dd>{s.webhooks.sent_24h}</dd></div>
              </dl>
            </div>
            <div className="panel"><div className="panel-head"><h2>Storage &amp; data</h2></div>
              <dl className="dl panel-body">
                <div><dt>Database</dt><dd>{mb(s.storage.database_bytes)}</dd></div>
                <div><dt>Documents</dt><dd>{mb(s.storage.documents_bytes)}</dd></div>
                <div><dt>Records</dt><dd>{s.counts.clients} clients · {s.counts.tasks} tasks · {s.counts.invoices} invoices</dd></div>
                <div><dt>Logins</dt><dd>{s.counts.users} staff · {s.counts.portal_users} client portal</dd></div>
              </dl>
              {(backupAgeDays === null || backupAgeDays > 2) && <div className="panel-body callout small" style={{ margin: '0 16px 16px' }}>Schedule <span className="mono">npm run backup</span> daily (cron) and copy the backups folder off the server.</div>}
            </div>
          </div>
          <BackupsPanel />
          <div className="panel">
            <div className="panel-head"><h2>Server errors (30 days)</h2><div className="spacer" />{!!s.errors.length && <button type="button" className="btn sm" onClick={() => clear.mutate()}>Clear log</button>}</div>
            {!s.errors.length ? <EmptyState title="No server errors" desc="Unexpected errors are recorded here and emailed to admins (once per hour per kind of error)." /> : (
              <div className="table-wrap"><table className="t">
                <thead><tr><th>Error</th><th>Where</th><th className="num">Count</th><th>Last seen</th></tr></thead>
                <tbody>{s.errors.map((e) => (
                  <tr key={e.fingerprint} className="clickable" onClick={() => setFp(e.fingerprint)}>
                    <td><div className="cell-clip">{e.message}</div></td><td className="mono small">{e.path || '—'}</td><td className="num">{e.count}</td><td className="nowrap">{fmtDateTime(e.last_at)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </div>
        </>
      )}
      <Modal open={!!fp} onClose={() => setFp(null)} large title="Error detail">
        {detail.data?.rows.map((r) => (
          <div key={r.id} className="stack-sm" style={{ marginBottom: 16 }}>
            <div className="small muted">{fmtDateTime(r.at)} · {r.method} {r.path}</div>
            <pre className="mono small" style={{ whiteSpace: 'pre-wrap', background: 'var(--ground)', padding: 10, borderRadius: 4, maxHeight: 240, overflow: 'auto' }}>{r.stack || r.message}</pre>
          </div>
        ))}
      </Modal>
    </div>
  );
}

interface Check { key: string; title: string; done: boolean; level: 'required' | 'recommended' | 'optional'; detail: string; link?: string; action?: string }
export function GoLiveChecklist() {
  const q = useQuery({ queryKey: ['system', 'readiness'], queryFn: () => api<{ checks: Check[]; remaining_required: number; remaining_recommended: number }>('/integrations/readiness') });
  const d = q.data;
  if (!d) return null;
  const groups: [Check['level'], string][] = [['required', 'Required before going live'], ['recommended', 'Recommended'], ['optional', 'Optional']];
  const done = d.checks.filter((c) => c.done).length;
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Go-live checklist</h2>
        <div className="spacer" />
        <StatusPill value={d.remaining_required ? `${d.remaining_required} required step${d.remaining_required === 1 ? '' : 's'} left` : 'Ready to go live'} tone={d.remaining_required ? 'warn' : 'good'} />
        <span className="small muted" style={{ marginLeft: 8 }}>{done}/{d.checks.length} done</span>
      </div>
      <div className="panel-body stack-sm">
        {groups.map(([level, label]) => (
          <div key={level}>
            <div className="label" style={{ margin: '4px 0 6px' }}>{label}</div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {d.checks.filter((c) => c.level === level).map((c) => (
                <li key={c.key} className="row golive-item" style={{ alignItems: 'flex-start', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--rule)' }}>
                  {c.done ? <CheckCircle2 size={17} strokeWidth={1.75} style={{ color: 'var(--good)', flexShrink: 0, marginTop: 2 }} />
                    : <Circle size={17} strokeWidth={1.75} style={{ color: level === 'required' ? 'var(--warn, #C75000)' : 'var(--faint)', flexShrink: 0, marginTop: 2 }} />}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: c.done ? 400 : 600 }}>{c.title}</div>
                    <div className="small muted">{c.detail}</div>
                  </div>
                  {!c.done && c.link && <Link className="btn sm golive-action" to={c.link}>{c.action || 'Open'}</Link>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function BackupsPanel() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system', 'backups'], queryFn: () => api<{ rows: { file: string; bytes: number; at: string }[]; last: { ok: boolean; at: string; error?: string } | null; dir: string }>('/integrations/backups') });
  const run = useMutation({
    mutationFn: () => api<{ file: string }>('/integrations/backups', { method: 'POST', body: {} }),
    onSuccess: (r) => { toast.success(`Backup ${r.file} written`); qc.invalidateQueries({ queryKey: ['system'] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = q.data?.rows || [];
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Backups</h2>
        <div className="spacer" />
        <button type="button" className="btn sm primary" disabled={run.isPending} onClick={() => run.mutate()}><HardDriveDownload size={14} /> {run.isPending ? 'Backing up…' : 'Back up now'}</button>
      </div>
      <div className="panel-body stack-sm">
        <p className="small muted">
          The server backs up the database, documents and encryption key every night at 2 am and keeps the last 30 copies in <span className="mono">{q.data?.dir}</span>.
          Download a copy every week and store it off the server (for example on the firm’s Google Drive). To restore, stop the server and replace <span className="mono">crm.db</span> with a backup file.
        </p>
        {q.data?.last && !q.data.last.ok && <div className="error-box"><span className="small">Last automatic backup failed ({fmtDateTime(q.data.last.at)}): {q.data.last.error}</span></div>}
        {!rows.length ? <div className="small muted">No backups yet.</div> : (
          <table className="t dense"><tbody>{rows.slice(0, 7).map((b) => (
            <tr key={b.file}><td className="mono small">{b.file}</td><td className="nowrap">{fmtDateTime(b.at)}</td><td className="num">{mb(b.bytes)}</td>
              <td className="num"><a className="btn ghost sm" href={`/api/integrations/backups/${b.file}`}><Download size={13} /> Download</a></td></tr>
          ))}</tbody></table>
        )}
      </div>
    </div>
  );
}
