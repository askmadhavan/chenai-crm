import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMonth } from '../lib/format';
import type { GstCell, GstDashboardResponse } from '../lib/types';
import { EmptyState, ErrorBox, LoadingTable, PageHead, Pagination, Popover, StatusPill } from '../components/ui';

type Quarter = 'all' | 'Q1' | 'Q2' | 'Q3' | 'Q4';

export function GstDashboardPage() {
  const { meta, can } = useAuth();
  const qc = useQueryClient();
  const [sp] = useSearchParams();

  const [fy, setFy] = useState(sp.get('fy') || '');
  const [qText, setQText] = useState(sp.get('q') || '');
  const [assignedTo, setAssignedTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [quarter, setQuarter] = useState<Quarter>('all');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  useEffect(() => {
    setPage(1);
  }, [fy, qText, assignedTo, statusFilter, limit]);

  const [pop, setPop] = useState<{
    clientId: number;
    clientName: string;
    returnType: string;
    period: string;
    cell: GstCell;
    anchor: DOMRect;
  } | null>(null);
  const [popNature, setPopNature] = useState<'Nil' | 'Regular'>('Regular');

  const q = useQuery({
    queryKey: ['dashboards', 'gst', { fy, q: qText, assigned_to: assignedTo, status: statusFilter, page, limit }],
    queryFn: () =>
      api<GstDashboardResponse & { total: number; page: number; limit: number; pages: number }>(
        `/dashboards/gst${qs({ fy: fy || undefined, q: qText.trim(), assigned_to: assignedTo, status: statusFilter, page, limit })}`,
      ),
  });

  const mut = useMutation({
    mutationFn: (body: { client_id: number; period: string; return_type: string; status: string | null; nature?: string }) =>
      api('/dashboards/gst', { method: 'PUT', body }),
    onSuccess: () => {
      toast.success('GST return updated');
      qc.invalidateQueries({ queryKey: ['dashboards', 'gst'] });
      setPop(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const allMonths = q.data?.months || [];
  const visibleIndices =
    quarter === 'Q1'
      ? [0, 1, 2]
      : quarter === 'Q2'
        ? [3, 4, 5]
        : quarter === 'Q3'
          ? [6, 7, 8]
          : quarter === 'Q4'
            ? [9, 10, 11]
            : allMonths.map((_, i) => i);
  const visibleMonths = visibleIndices.map((i) => allMonths[i]).filter(Boolean);
  const rows = q.data?.rows || [];
  const total = q.data?.total ?? rows.length;
  const pages = q.data?.pages ?? 1;
  const counts = q.data?.counts || {};

  const handleExport = async () => {
    try {
      const full = await api<GstDashboardResponse>(
        `/dashboards/gst${qs({ fy: fy || undefined, q: qText.trim(), assigned_to: assignedTo, status: statusFilter, page: 1, limit: 10000 })}`,
      );
      const cols = [
        { key: 'lead_code', label: 'Lead code', width: 15 },
        { key: 'name', label: 'Name of client', width: 28 },
        { key: 'gstin', label: 'GSTIN', width: 18 },
        { key: 'scheme', label: 'Scheme', width: 12 },
        { key: 'return_type', label: 'Return', width: 12 },
        ...visibleMonths.flatMap((m) => [
          { key: `${m}_type`, label: `${fmtMonth(m)} Type`, width: 12 },
          { key: `${m}_status`, label: `${fmtMonth(m)} Status`, width: 16 },
        ]),
      ];
      const exportRows: Record<string, unknown>[] = [];
      for (const r of full.rows) {
        for (const l of r.lines) {
          const obj: Record<string, unknown> = {
            lead_code: r.lead_code,
            name: r.name,
            gstin: r.gstin || '',
            scheme: r.gst_scheme || 'Monthly',
            return_type: l.return_type,
          };
          visibleIndices.forEach((idx) => {
            const m = allMonths[idx];
            const cell = l.cells[idx];
            obj[`${m}_type`] = cell?.nature || '';
            obj[`${m}_status`] = cell?.status || '';
          });
          exportRows.push(obj);
        }
      }
      await downloadExcel(`gst-returns-${q.data?.fy || 'fy'}`, [{ name: 'GST Returns', columns: cols, rows: exportRows }]);
      toast.success('Exported GST returns Excel');
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="page wide stack">
      <PageHead
        title="GST returns"
        actions={
          <>
            {can('export') && (
              <button type="button" className="btn" onClick={handleExport} disabled={!rows.length}>
                <Download size={14} strokeWidth={1.5} />
                <span>Export Excel</span>
              </button>
            )}
          </>
        }
      />

      <div className="panel">
        <div className="filters">
          <input
            className="input grow"
            placeholder="Search client, GSTIN, or lead code…"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
          />
          <select className="input mono" value={fy || q.data?.fy || ''} onChange={(e) => setFy(e.target.value)}>
            {(meta?.fyList || []).map((f) => (
              <option key={f} value={f}>
                FY {f}
              </option>
            ))}
          </select>
          <div className="seg">
            {(['all', 'Q1', 'Q2', 'Q3', 'Q4'] as Quarter[]).map((qt) => (
              <button key={qt} type="button" aria-pressed={quarter === qt} onClick={() => setQuarter(qt)}>
                {qt === 'all' ? 'Full FY' : qt}
              </button>
            ))}
          </div>
          <select className="input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">All owners</option>
            {(meta?.users || []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="active">Active clients</option>
            <option value="all">Include left clients</option>
          </select>
        </div>

        {q.error && (
          <div className="panel-body">
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isLoading ? (
          <LoadingTable cols={8} rows={8} />
        ) : !rows.length ? (
          <EmptyState title="No GST-registered clients found" desc="Clients marked GST registered appear here with their return schedule." />
        ) : (
          <>
            <div className="table-wrap">
            <table className="t dense grid-table">
              <thead>
                <tr className="group-head">
                  <th className="sticky-col" rowSpan={2}>
                    Name of client
                  </th>
                  <th rowSpan={2}>Return</th>
                  {visibleMonths.map((m) => (
                    <th key={m} colSpan={2} style={{ borderLeft: '1px solid var(--border)' }}>
                      <div>{fmtMonth(m)}</div>
                      {counts[m] && (
                        <div className="row" style={{ gap: 6, marginTop: 2, fontWeight: 400 }}>
                          <span className="small" style={{ color: 'var(--good)' }}>
                            {counts[m].Filed || 0}F
                          </span>
                          <span className="small" style={{ color: 'var(--bad)' }}>
                            {counts[m]['Not filed'] || 0}N
                          </span>
                          {counts[m]['Tax payment pending'] ? (
                            <span className="small" style={{ color: 'var(--warn)' }}>
                              {counts[m]['Tax payment pending']}T
                            </span>
                          ) : null}
                        </div>
                      )}
                    </th>
                  ))}
                </tr>
                <tr>
                  {visibleMonths.map((m) => (
                    <React.Fragment key={`${m}-sub`}>
                      <th style={{ borderLeft: '1px solid var(--border)' }}>Type</th>
                      <th>Status</th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) =>
                  c.lines.map((line, li) => (
                    <tr key={`${c.id}-${line.return_type}`}>
                      {li === 0 && (
                        <td className="sticky-col" rowSpan={c.lines.length} style={{ verticalAlign: 'top', paddingTop: 10 }}>
                          <div className="cell-title" title={c.name}>
                            <Link className="link" to={`/clients/${c.id}`}>
                              {c.name}
                            </Link>
                          </div>
                          <div className="cell-sub">
                            <span className="mono">{c.lead_code}</span> · {c.gst_scheme || 'Monthly'}
                          </div>
                        </td>
                      )}
                      <td className="nowrap" style={{ fontWeight: 500 }}>{line.return_type}</td>
                      {visibleIndices.map((idx) => {
                        const m = allMonths[idx];
                        const cell = line.cells[idx] || { status: null };
                        const disabled = !can('edit') || cell.status === 'NA' || cell.status === '—';
                        if (cell.status === 'NA' || cell.status === '—') {
                          return (
                            <td
                              key={`${c.id}-${line.return_type}-${m}`}
                              colSpan={2}
                              className="small faint"
                              style={{ borderLeft: '1px solid var(--border)' }}
                              title={cell.status === 'NA' ? 'Not registered for GST in this period' : 'Not due this month for this filing scheme'}
                            >
                              {cell.status === 'NA' ? 'NA' : 'Not due'}
                            </td>
                          );
                        }
                        return (
                          <React.Fragment key={`${c.id}-${line.return_type}-${m}`}>
                            <td style={{ borderLeft: '1px solid var(--border)' }}>
                              {cell.status === 'NA' || cell.status === '—' ? (
                                <span className="faint">{cell.status}</span>
                              ) : (
                                <span className="small muted">{cell.nature || '—'}</span>
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="cell-btn"
                                disabled={disabled}
                                onClick={(e) => {
                                  setPopNature(cell.nature || 'Regular');
                                  setPop({
                                    clientId: c.id,
                                    clientName: c.name,
                                    returnType: line.return_type,
                                    period: m,
                                    cell,
                                    anchor: e.currentTarget.getBoundingClientRect(),
                                  });
                                }}
                              >
                                {cell.status ? (
                                  <StatusPill
                                    value={cell.status}
                                    na={cell.status === 'NA' || cell.status === '—'}
                                    auto={cell.source === 'auto'}
                                  />
                                ) : (
                                  <span className="faint">—</span>
                                )}
                              </button>
                            </td>
                          </React.Fragment>
                        );
                      })}
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          <Pagination page={page} limit={limit} total={total} pages={pages} onPage={setPage} onLimit={setLimit} />
        </>
        )}
      </div>

      <Popover anchor={pop?.anchor || null} onClose={() => setPop(null)}>
        {pop && (
          <div className="stack-sm">
            <div className="small muted" style={{ padding: '4px 8px 0' }}>
              {pop.clientName} · {pop.returnType} · {fmtMonth(pop.period)}
            </div>
            <div className="seg" style={{ margin: '0 8px' }}>
              {(['Regular', 'Nil'] as const).map((nat) => (
                <button
                  key={nat}
                  type="button"
                  aria-pressed={popNature === nat}
                  onClick={() => setPopNature(nat)}
                >
                  {nat}
                </button>
              ))}
            </div>
            <div>
              {(meta?.gstStatuses || []).map((st) => (
                <button
                  key={st}
                  type="button"
                  className="opt"
                  aria-checked={pop.cell.status === st}
                  onClick={() =>
                    mut.mutate({
                      client_id: pop.clientId,
                      period: pop.period,
                      return_type: pop.returnType,
                      status: st,
                      nature: popNature,
                    })
                  }
                >
                  <StatusPill value={st} />
                </button>
              ))}
              <button
                type="button"
                className="opt small muted"
                onClick={() =>
                  mut.mutate({
                    client_id: pop.clientId,
                    period: pop.period,
                    return_type: pop.returnType,
                    status: null,
                  })
                }
              >
                Clear entry
              </button>
            </div>
          </div>
        )}
      </Popover>
    </div>
  );
}
