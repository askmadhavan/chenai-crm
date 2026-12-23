import React, { useState } from 'react';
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
