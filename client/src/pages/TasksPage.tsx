import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtMoney, fmtMonth, isOverdue } from '../lib/format';
import type { TaskRecord } from '../lib/types';
import { EmptyState, ErrorBox, LoadingTable, PageHead, Pagination, Popover, StaffAvatar, StatusPill } from '../components/ui';
import { TaskFormModal } from '../components/TaskFormModal';
import { TaskDrawer } from '../components/TaskDrawer';
import { BulkTasksBar } from '../components/Platform';

export function TasksPage({ mineOnly = false }: { mineOnly?: boolean }) {
  const { meta, can } = useAuth();
  const canBulk = can('reassign') || can('edit');
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();

  const [qText, setQText] = useState(sp.get('q') || '');
  const [status, setStatus] = useState(sp.get('status') || '');
  const [paymentStatus, setPaymentStatus] = useState(sp.get('payment_status') || '');
  const [assignee, setAssignee] = useState(sp.get('assignee') || '');
  const [category, setCategory] = useState(sp.get('category') || '');
  const [openOnly, setOpenOnly] = useState(sp.get('open') === '1');
  const [overdueOnly, setOverdueOnly] = useState(sp.get('overdue') === '1');
  const [sortDue, setSortDue] = useState(false);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);

  useEffect(() => {
    setPage(1);
  }, [mineOnly, qText, status, paymentStatus, assignee, category, openOnly, overdueOnly, sortDue, limit]);

  const [newOpen, setNewOpen] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const toggleSel = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [activeTaskId, setActiveTaskId] = useState<number | null>(() =>
    sp.get('open') && !['1', '0', 'true', 'false'].includes(sp.get('open')!) ? Number(sp.get('open')) : null,
  );

  // Sync URL ?open=<taskId> from global search
  useEffect(() => {
    const o = sp.get('open');
    if (o && /^\d+$/.test(o) && Number(o) > 1) {
      setActiveTaskId(Number(o));
    }
  }, [sp]);

  const [pop, setPop] = useState<{ task: TaskRecord; anchor: DOMRect } | null>(null);

  const q = useQuery({
    queryKey: [
      'tasks',
      {
        mine: mineOnly ? '1' : '',
        q: qText,
        status,
        payment_status: paymentStatus,
        assignee: mineOnly ? '' : assignee,
        category,
        open: openOnly ? '1' : '',
        overdue: overdueOnly ? '1' : '',
        sort: sortDue ? 'due' : '',
        page,
        limit,
      },
    ],
    queryFn: () =>
      api<{
        rows: TaskRecord[];
        total: number;
        summary?: { total: number; open: number; overdue: number; completed: number; pay_pending: number };
        page: number;
        limit: number;
        pages: number;
      }>(
        `/tasks${qs({
          mine: mineOnly ? '1' : undefined,
          q: qText.trim(),
          status,
          payment_status: paymentStatus,
          assignee: mineOnly ? undefined : assignee,
          category,
          open: openOnly ? '1' : undefined,
          overdue: overdueOnly ? '1' : undefined,
          sort: sortDue ? 'due' : undefined,
          page,
          limit,
        })}`,
      ),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, nextStatus }: { id: number; nextStatus: string }) =>
      api(`/tasks/${id}`, { method: 'PATCH', body: { status: nextStatus } }),
    onSuccess: () => {
      toast.success('Task status updated');
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      setPop(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = q.data?.rows || [];
  const total = q.data?.total ?? rows.length;
  const pages = q.data?.pages ?? 1;
  const categories = Array.from(new Set((meta?.taskTypes || []).map((t) => t.category)));
  const openCount = q.data?.summary?.open ?? rows.filter((r) => r.status !== 'Completed').length;
  const overdueCount = q.data?.summary?.overdue ?? rows.filter((r) => isOverdue(r.due_date, r.status, meta?.today)).length;
  const completedCount = q.data?.summary?.completed ?? rows.filter((r) => r.status === 'Completed').length;
  const payPendingCount = q.data?.summary?.pay_pending ?? rows.filter((r) => r.payment_status === 'Invoice shared – payment pending').length;

  const handleExport = async () => {
    try {
      const full = await api<{ rows: TaskRecord[] }>(
        `/tasks${qs({
          mine: mineOnly ? '1' : undefined,
          q: qText.trim(),
          status,
          payment_status: paymentStatus,
          assignee: mineOnly ? undefined : assignee,
          category,
          open: openOnly ? '1' : undefined,
          overdue: overdueOnly ? '1' : undefined,
          sort: sortDue ? 'due' : undefined,
          page: 1,
          limit: 10000,
        })}`,
      );
      await downloadExcel(mineOnly ? 'my-tasks' : 'tasks', [
        {
          name: 'Tasks',
          columns: [
            { key: 'reference_no', label: 'Reference no.', width: 16 },
            { key: 'nature_of_work', label: 'Nature of work', width: 28 },
            { key: 'lead_code', label: 'Lead code', width: 16 },
            { key: 'client_name', label: 'Client / Lead', width: 28 },
            { key: 'created_at', label: 'Date of creation', type: 'date', width: 15 },
            { key: 'docs_received_date', label: 'Date docs received', type: 'date', width: 15 },
            { key: 'assignee_name', label: 'Handled by', width: 18 },
            { key: 'due_date', label: 'Due date', type: 'date', width: 14 },
            { key: 'reporting_to_name', label: 'Reporting to', width: 18 },
            { key: 'status', label: 'Status', width: 22 },
            { key: 'payment_status', label: 'Payment status', width: 26 },
            { key: 'advance_amount', label: 'Advance amount', type: 'number', width: 14 },
            { key: 'description', label: 'Brief description', width: 32 },
          ],
          rows: full.rows as any[],
        },
      ]);
      toast.success('Exported tasks Excel');
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="page wide stack">
      <PageHead
        title={mineOnly ? 'My tasks' : 'Tasks'}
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
                <span>New task</span>
              </button>
            )}
          </>
        }
      />

      <div className="kpis">
        <div className="kpi">
          <div className="v">{total.toLocaleString('en-IN')}</div>
          <div className="k">Matching tasks</div>
        </div>
        <div className="kpi">
          <div className="v">{openCount.toLocaleString('en-IN')}</div>
          <div className="k">Open</div>
        </div>
        <div className={`kpi${overdueCount ? ' alert' : ''}`}>
          <div className="v">{overdueCount.toLocaleString('en-IN')}</div>
          <div className="k">Overdue</div>
        </div>
        <div className="kpi">
          <div className="v">{completedCount.toLocaleString('en-IN')}</div>
          <div className="k">Completed</div>
        </div>
        <div className="kpi auto">
          <div className="v">{payPendingCount.toLocaleString('en-IN')}</div>
          <div className="k">Payment pending</div>
        </div>
      </div>

      <div className="panel">
        <div className="filters">
          <input
            className="input grow"
            placeholder="Search ref no., work, client, lead code, or description…"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
          />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {(meta?.taskStatuses || []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select className="input" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
            <option value="">All payment stages</option>
            {(meta?.paymentStatuses || []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {!mineOnly && (
            <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">All assignees</option>
              {(meta?.users || []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
            <span>Open only</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
            <span>Overdue</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={sortDue} onChange={(e) => setSortDue(e.target.checked)} />
            <span>Sort by due</span>
          </label>
        </div>

        {q.error && (
          <div className="panel-body">
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isLoading ? (
          <LoadingTable cols={9} rows={8} />
        ) : !rows.length ? (
          <EmptyState
            title="No tasks found"
            desc="Adjust your filters or create a new task."
            action={
              can('create') ? (
                <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
                  New task
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            {selected.size > 0 && <BulkTasksBar ids={[...selected]} onDone={() => setSelected(new Set())} />}
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    {canBulk && (
                      <th style={{ width: 36 }}>
                        <input type="checkbox" aria-label="Select all on this page" checked={rows.length > 0 && rows.every((r) => selected.has(r.id))}
                          onChange={(e) => setSelected(e.target.checked ? new Set([...selected, ...rows.map((r) => r.id)]) : new Set([...selected].filter((id) => !rows.some((r) => r.id === id))))} />
                      </th>
                    )}
                    <th>S.No</th>
                    <th>Reference</th>
                    <th>Nature of work</th>
                    <th>Client</th>
                    <th>Created</th>
                    <th>Docs recd.</th>
                    <th>Handled by</th>
                    <th>Due date</th>
                    <th>Reporting to</th>
                    <th>Status</th>
                    <th>Billing</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t, idx) => {
                    const over = isOverdue(t.due_date, t.status, meta?.today);
                    const workLabel = `${t.nature_of_work}${t.period_month ? ` · ${fmtMonth(t.period_month)}` : t.period_fy ? ` · FY ${t.period_fy}` : ''}`;
                    return (
                      <tr key={t.id} className="clickable" onClick={() => setActiveTaskId(t.id)}>
                        {canBulk && (
                          <td onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" aria-label={`Select ${t.reference_no}`} checked={selected.has(t.id)} onChange={() => toggleSel(t.id)} />
                          </td>
                        )}
                        <td className="nowrap tnum">{((page - 1) * limit + idx + 1).toLocaleString('en-IN')}</td>
                        <td className="mono">{t.reference_no}</td>
                        <td>
                          <div className="cell-title" title={workLabel}>
                            {workLabel}
                          </div>
                          {t.description && (
                            <div className="cell-sub" title={t.description}>
                              {t.description}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="cell-title" title={t.client_name || undefined}>
                            {t.client_id ? (
                              <Link className="link" to={`/clients/${t.client_id}`} onClick={(e) => e.stopPropagation()}>
                                {t.client_name}
                              </Link>
                            ) : (
                              <span>{t.client_name || '—'}</span>
                            )}
                          </div>
                          {t.lead_code && <div className="cell-sub mono">{t.lead_code}</div>}
                        </td>
                        <td className="nowrap tnum">{fmtDate(t.created_at)}</td>
                        <td className="nowrap tnum">{fmtDate(t.docs_received_date)}</td>
                        <td>
                          {t.assignee_name ? (
                            <div className="row" style={{ gap: 7 }}>
                              <StaffAvatar name={t.assignee_name} size={22} />
                              <span className="nowrap">{t.assignee_name}</span>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="nowrap tnum" style={{ color: over ? "var(--bad)" : undefined, fontWeight: over ? 500 : undefined }}>
                          {fmtDate(t.due_date)}
                        </td>
                        <td className="nowrap">{t.reporting_to_name || '—'}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="cell-btn"
                            disabled={!can('edit')}
                            onClick={(e) => setPop({ task: t, anchor: e.currentTarget.getBoundingClientRect() })}
                          >
                            <StatusPill value={t.status} />
                          </button>
                        </td>
                        <td>
                          {t.payment_status ? (
                            <StatusPill value={t.payment_status} auto={t.payment_status === 'Invoice not shared'} />
                          ) : t.advance_paid ? (
                            <span className="small mono">Adv {fmtMoney(t.advance_amount)}</span>
                          ) : (
                            <span className="faint">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} limit={limit} total={total} pages={pages} onPage={setPage} onLimit={setLimit} />
          </>
        )}
      </div>

      <Popover anchor={pop?.anchor || null} onClose={() => setPop(null)}>
        {pop && (
          <div>
            <div className="small muted" style={{ padding: '4px 8px' }}>
              {pop.task.reference_no} · Status
            </div>
            {(meta?.taskStatuses || []).map((st) => (
              <button
                key={st}
                type="button"
                className="opt"
                aria-checked={pop.task.status === st}
                onClick={() => statusMut.mutate({ id: pop.task.id, nextStatus: st })}
              >
                <StatusPill value={st} />
                <span className="spacer" />
                {pop.task.status === st && <Check size={14} />}
              </button>
            ))}
          </div>
        )}
      </Popover>

      <TaskFormModal open={newOpen} onClose={() => setNewOpen(false)} />
      <TaskDrawer
        taskId={activeTaskId}
        onClose={() => {
          setActiveTaskId(null);
          if (sp.has('open')) {
            const next = new URLSearchParams(sp);
            next.delete('open');
            setSp(next, { replace: true });
          }
        }}
      />
    </div>
  );
}
