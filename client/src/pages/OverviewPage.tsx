import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Plus } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtMoney, isOverdue } from '../lib/format';
import { EmptyState, ErrorBox, LoadingTable, PageHead, StaffAvatar, StatusPill } from '../components/ui';
import { TaskFormModal } from '../components/TaskFormModal';
import { TaskDrawer } from '../components/TaskDrawer';

interface OverviewResponse {
  mine: {
    id: number;
    reference_no: string;
    nature_of_work: string;
    status: string;
    due_date: string | null;
    client_id: number | null;
    lead_id: number | null;
    client_name: string;
    lead_code: string;
  }[];
  counts: {
    open: number;
    overdue: number;
    due_week: number;
    docs_pending: number;
    invoice_not_shared: number;
    payment_pending: number;
    outstanding_amount: number;
  };
  leads: { new: number; assigned: number; last7: number };
  newLeads: {
    id: number;
    lead_code: string;
    name: string;
    source: string;
    service_required: string | null;
    created_at: string;
  }[];
  workload: { id: number; name: string; open: number; overdue: number }[];
}

export function OverviewPage() {
  const { meta, can, isAdmin } = useAuth();
  const nav = useNavigate();
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null);

  const q = useQuery({
    queryKey: ['overview'],
    queryFn: () => api<OverviewResponse>('/overview'),
  });

  // With nothing of their own open, a manager's most useful list is the team's overdue work.
  const teamMode = !!q.data && !q.data.mine?.length && can('view_all');
  const teamQ = useQuery({
    queryKey: ['overview-team-overdue'],
    queryFn: () =>
      api<{ rows: (OverviewResponse['mine'][number] & { assignee_name: string | null })[]; total: number }>(
        '/tasks?overdue=1&sort=due&limit=8',
      ),
    enabled: teamMode,
  });
  const list = teamMode ? teamQ.data?.rows || [] : q.data?.mine || [];
  const listLoading = q.isLoading || (teamMode && teamQ.isLoading);

  const c = q.data?.counts;
  const leads = q.data?.leads;
  const workload = q.data?.workload || [];
  const maxOpen = Math.max(1, ...workload.map((w) => w.open || 0));

  return (
    <div className="page stack">
      {isAdmin && !meta?.demo && <SetupBanner />}
      <PageHead
        title="Overview"
        actions={
          can('create') ? (
            <>
              <button type="button" className="btn" onClick={() => nav('/leads?new=1')}>
                <Plus size={14} strokeWidth={1.5} />
                <span>New lead</span>
              </button>
              <button type="button" className="btn primary" onClick={() => setNewTaskOpen(true)}>
                <Plus size={15} strokeWidth={1.75} />
                <span>New task</span>
              </button>
            </>
          ) : undefined
        }
      />

      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}

      <div className="pipeline">
        <Link className="pipe-step active" to="/leads?status=New">
          <div className="pipe-head">
            <span className="pipe-num">1</span>
            <span className="pipe-title">Lead captured</span>
          </div>
          <div className="pipe-count">{leads?.new ?? '—'}</div>
        </Link>

        <Link className="pipe-step" to="/leads?status=Assigned">
          <div className="pipe-head">
            <span className="pipe-num">2</span>
            <span className="pipe-title">Assigned</span>
          </div>
          <div className="pipe-count">{leads?.assigned ?? '—'}</div>
        </Link>

        <Link className="pipe-step" to="/tasks?open=1">
          <div className="pipe-head">
            <span className="pipe-num">3</span>
            <span className="pipe-title">Work in progress</span>
          </div>
          <div className="pipe-count">
            {c?.open ?? '—'}
            {c && c.overdue > 0 && (
              <span className="small" style={{ color: 'var(--bad)', fontWeight: 500, marginLeft: 8 }}>
                {c.overdue} overdue
              </span>
            )}
          </div>
        </Link>

        <Link className="pipe-step auto" to="/tasks?payment_status=Invoice+not+shared">
          <div className="pipe-head">
            <span className="pipe-num">4</span>
            <span className="pipe-title">Invoice not shared</span>
          </div>
          <div className="pipe-count" style={{ color: 'var(--measured)' }}>
            {c?.invoice_not_shared ?? '—'}
          </div>
        </Link>

        <Link className="pipe-step done" to="/tasks?payment_status=Invoice+shared+%E2%80%93+payment+pending">
          <div className="pipe-head">
            <span className="pipe-num">5</span>
            <span className="pipe-title">Payment pending</span>
          </div>
          <div className="pipe-count">
            {fmtMoney(c?.outstanding_amount ?? 0)}
            <span className="small muted" style={{ fontWeight: 400, marginLeft: 8 }}>
              {c?.payment_pending ?? 0}
            </span>
          </div>
        </Link>
      </div>

      <div className="split">
        <div className="panel">
          <div className="panel-head">
            <h2>{teamMode ? 'Overdue across the team' : 'My open tasks'}</h2>
            <span className="small muted">{teamMode ? teamQ.data?.total ?? 0 : q.data?.mine?.length || 0}</span>
            <div className="spacer" />
            <Link className="btn ghost sm" to={teamMode ? '/tasks?overdue=1' : '/my-tasks'}>
              <span>View all</span>
              <ArrowUpRight size={13} strokeWidth={1.5} />
            </Link>
          </div>
          {listLoading ? (
            <LoadingTable cols={4} rows={6} />
          ) : !list.length ? (
            <EmptyState title={teamMode ? 'Nothing overdue across the team' : 'No open tasks assigned to you'} />
          ) : (
            <div className="table-wrap">
              <table className="t dense">
                <thead>
                  <tr>
                    {!teamMode && <th>Ref</th>}
                    <th>Nature of work</th>
                    <th>Client</th>
                    <th>Due date</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, 8).map((t) => {
                    const over = isOverdue(t.due_date, t.status, meta?.today);
                    return (
                      <tr key={t.id} className="clickable" onClick={() => setActiveTaskId(t.id)}>
                        {!teamMode && <td className="mono">{t.reference_no}</td>}
                        <td>
                          <div className="cell-title" title={t.nature_of_work}>
                            {t.nature_of_work}
                          </div>
                          {teamMode && 'assignee_name' in t && t.assignee_name ? (
                            <div className="cell-sub">{String(t.assignee_name)}</div>
                          ) : null}
                        </td>
                        <td>
                          <div className="cell-title" title={t.client_name}>
                            {t.client_name}
                          </div>
                          <div className="cell-sub mono">{t.lead_code}</div>
                        </td>
                        <td className="nowrap tnum" style={{ color: over ? "var(--bad)" : undefined, fontWeight: over ? 500 : undefined }}>
                          {fmtDate(t.due_date)}
                        </td>
                        <td>
                          <StatusPill value={t.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="panel">
            <div className="panel-head">
              <h2>New leads</h2>
              <div className="spacer" />
              <Link className="btn ghost sm" to="/leads">
                <span>All leads</span>
                <ArrowUpRight size={13} strokeWidth={1.5} />
              </Link>
            </div>
            {q.isLoading ? (
              <LoadingTable cols={2} rows={4} />
            ) : !q.data?.newLeads?.length ? (
              <EmptyState title="No new leads" />
            ) : (
              <div className="table-wrap">
                <table className="t dense">
                  <thead>
                    <tr>
                      <th>Enquiry</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.newLeads.slice(0, 5).map((l) => (
                      <tr key={l.id}>
                        <td>
                          <Link className="link" to={`/leads?open=${l.id}`}>
                            {l.name}
                          </Link>
                          <div className="cell-sub mono">{l.lead_code}</div>
                        </td>
                        <td>
                          <StatusPill value={l.source} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {workload.length > 0 && (
            <div className="panel">
              <div className="panel-head">
                <h2>Team workload</h2>
                <div className="spacer" />
                <span className="small muted">Open / Overdue</span>
              </div>
              <div className="panel-body" style={{ paddingTop: 8, paddingBottom: 8 }}>
                {workload.map((w) => {
                  const open = w.open || 0;
                  const overdue = w.overdue || 0;
                  const pct = Math.round((open / maxOpen) * 100);
                  return (
                    <div key={w.id} className="bar-row">
                      <Link className="link row" style={{ gap: 8, minWidth: 0 }} to={`/tasks?assignee=${w.id}&open=1`}>
                        <StaffAvatar name={w.name} size={22} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {w.name}
                        </span>
                      </Link>
                      <div className="bar-track" title={`${open} open (${overdue} overdue)`}>
                        <div className={`bar-fill${overdue > 0 ? ' alert' : ''}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="num mono small">
                        <strong>{open}</strong>
                        <span className="muted"> / </span>
                        <span style={{ color: overdue ? 'var(--bad)' : 'var(--faint)' }}>{overdue}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <TaskFormModal open={newTaskOpen} onClose={() => setNewTaskOpen(false)} />
      <TaskDrawer taskId={activeTaskId} onClose={() => setActiveTaskId(null)} />
    </div>
  );
}

/** Admin-only reminder while required go-live steps are still open. */
function SetupBanner() {
  const q = useQuery({ queryKey: ['system', 'readiness'], queryFn: () => api<{ remaining_required: number; checks: { title: string; done: boolean; level: string }[] }>('/integrations/readiness'), staleTime: 300_000 });
  const n = q.data?.remaining_required ?? 0;
  if (!n) return null;
  const next = q.data!.checks.find((c) => !c.done && c.level === 'required');
  return (
    <div className="callout row" style={{ gap: 12 }}>
      <span className="small"><b>{n} setup step{n === 1 ? '' : 's'} left before going live.</b> Next: {next?.title}.</span>
      <div className="spacer" />
      <Link className="btn sm primary" to="/system">Open checklist</Link>
    </div>
  );
}
