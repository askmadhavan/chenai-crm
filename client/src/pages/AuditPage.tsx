import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { EmptyState, ErrorBox, LoadingTable, PageHead, Pagination } from '../components/ui';

interface AuditRow {
  id: number;
  user_id: number | null;
  user_name: string | null;
  action: string;
  entity: string | null;
  entity_id: number | null;
  detail: string | null;
  ip: string | null;
  at: string;
}

const ACTION_FILTERS = [
  { value: '', label: 'All events' },
  { value: 'credential.view', label: 'Credential views' },
  { value: 'credential.', label: 'All credential events' },
  { value: 'auth.', label: 'Sign-ins & passwords' },
  { value: 'user.', label: 'Users & rights' },
  { value: 'client.', label: 'Clients' },
  { value: 'lead.', label: 'Leads' },
  { value: 'import.', label: 'Excel imports' },
  { value: 'export', label: 'Excel exports' },
];

export function AuditPage() {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);

  useEffect(() => {
    setPage(1);
  }, [action, limit]);

  const q = useQuery({
    queryKey: ['audit', action, page, limit],
    queryFn: () =>
      api<{ rows: AuditRow[]; total: number; page: number; limit: number; pages: number }>(
        `/audit${qs({ action, page, limit })}`,
      ),
  });

  const rows = q.data?.rows || [];
  const total = q.data?.total ?? rows.length;
  const pages = q.data?.pages ?? 1;

  return (
    <div className="page stack">
      <PageHead
        title="Audit log"
      />

      <div className="panel">
        <div className="filters">
          <select className="input" value={action} onChange={(e) => setAction(e.target.value)}>
            {ACTION_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        {q.error && (
          <div className="panel-body">
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isLoading ? (
          <LoadingTable cols={5} rows={8} />
        ) : !rows.length ? (
          <EmptyState title="No matching audit events" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Target</th>
                    <th>Detail</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="tnum nowrap">{fmtDateTime(r.at)}</td>
                      <td className="nowrap">{r.user_name || 'System'}</td>
                      <td className="mono">{r.action}</td>
                      <td className="mono small">
                        {r.entity ? `${r.entity}#${r.entity_id ?? ''}` : '—'}
                      </td>
                      <td>
                        <div className="cell-clip mono small" title={r.detail || undefined}>
                          {r.detail || '—'}
                        </div>
                      </td>
                      <td className="mono small">{r.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} limit={limit} total={total} pages={pages} onPage={setPage} onLimit={setLimit} />
          </>
        )}
      </div>
    </div>
  );
}
