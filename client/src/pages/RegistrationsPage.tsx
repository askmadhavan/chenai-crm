import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import type { RegistrationRow } from '../lib/types';
import { EmptyState, ErrorBox, LoadingTable, Modal, PageHead, Pagination, Popover, StatusPill } from '../components/ui';

interface RegResponse {
  rows: RegistrationRow[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  summary: Record<string, Record<string, number>>;
}

export function RegistrationsPage() {
  const { meta, can } = useAuth();
  const qc = useQueryClient();

  const [overallFilter, setOverallFilter] = useState('');
  const [handledBy, setHandledBy] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [newOpen, setNewOpen] = useState(false);
  const [editRow, setEditRow] = useState<RegistrationRow | null>(null);
  const [pop, setPop] = useState<{ row: RegistrationRow; step: string; label: string; anchor: DOMRect } | null>(null);

  useEffect(() => {
    setPage(1);
  }, [overallFilter, handledBy, limit]);

  const q = useQuery({
    queryKey: ['dashboards', 'registrations', { overall: overallFilter, handled_by: handledBy, page, limit }],
    queryFn: () =>
      api<RegResponse>(`/dashboards/registrations${qs({ overall: overallFilter, handled_by: handledBy, page, limit })}`),
  });

  const patchMut = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) =>
      api(`/dashboards/registrations/${id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast.success('Registration updated');
      qc.invalidateQueries({ queryKey: ['dashboards', 'registrations'] });
      setPop(null);
      setEditRow(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = q.data?.rows || [];
  const total = q.data?.total ?? rows.length;
  const pages = q.data?.pages ?? 1;
  const summary = q.data?.summary || {};
  const steps = meta?.regSteps || [];

  const handleExport = async () => {
    try {
      const full = await api<RegResponse>(`/dashboards/registrations${qs({ overall: overallFilter, handled_by: handledBy, page: 1, limit: 10000 })}`);
      await downloadExcel('company-registrations', [
        {
          name: 'Registrations',
          columns: [
            { key: 'lead_code', label: 'Lead code', width: 16 },
            { key: 'client_name', label: 'Name of client', width: 28 },
            { key: 'mobile', label: 'Mobile', width: 16 },
            { key: 'email', label: 'Email', width: 24 },
            { key: 'referred_by', label: 'Referred by', width: 18 },
            { key: 'docs_received_date', label: 'Date docs received', type: 'date', width: 16 },
            { key: 'handled_by_name', label: 'Handled by', width: 18 },
            ...steps.map((s) => ({ key: s.key, label: s.label, width: 18 })),
            { key: 'remarks', label: 'Remarks', width: 28 },
          ],
          rows: full.rows as any[],
        },
      ]);
      toast.success('Exported company-registrations.xlsx');
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="page wide stack">
      <PageHead
        title="Company registrations"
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
                <span>New registration</span>
              </button>
            )}
          </>
        }
      />

      <div className="kpis">
        <button type="button" className="kpi" onClick={() => setOverallFilter('')}>
          <div className="v">{rows.length}</div>
          <div className="k">Total tracked</div>
        </button>
        {(meta?.regStepStatuses || ['Pending', 'Completed', 'Docs not received']).map((st) => (
          <button
            key={st}
            type="button"
            className={`kpi${st === 'Docs not received' ? ' alert' : ''}`}
            onClick={() => setOverallFilter((prev) => (prev === st ? '' : st))}
          >
            <div className="v">{summary.overall?.[st] ?? 0}</div>
            <div className="k">Overall: {st}</div>
          </button>
        ))}
      </div>

      <div className="panel">
        <div className="filters">
          <select className="input" value={overallFilter} onChange={(e) => setOverallFilter(e.target.value)}>
            <option value="">All overall statuses</option>
            {(meta?.regStepStatuses || []).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select className="input" value={handledBy} onChange={(e) => setHandledBy(e.target.value)}>
            <option value="">All handlers</option>
            {(meta?.users || []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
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
          <LoadingTable cols={10} rows={6} />
        ) : !rows.length ? (
          <EmptyState
            title="No company registrations tracked"
            desc="Registrations appear automatically when a Registration task is created for a lead or client."
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="t dense grid-table">
                <thead>
                  <tr>
                    <th className="sticky-col">Name of client</th>
                    <th>Contact</th>
                    <th>Referred by</th>
                    <th>Docs recd.</th>
                    <th>Handled by</th>
                    {steps.map((s) => (
                      <th key={s.key}>{s.label}</th>
                    ))}
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="sticky-col">
                        <div className="cell-title" title={r.client_name}>
                          {r.client_id_ref ? (
                            <Link className="link" to={`/clients/${r.client_id_ref}`}>
                              {r.client_name}
                            </Link>
                          ) : r.lead_id ? (
                            <Link className="link" to={`/leads?open=${r.lead_id}`}>
                              {r.client_name}
                            </Link>
                          ) : (
                            r.client_name
                          )}
                        </div>
                        <div className="cell-sub">
                          <span className="mono">{r.lead_code || '—'}</span>
                          {r.entity_type ? ` · ${r.entity_type}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="mono">{r.mobile || '—'}</div>
                        {r.email && (
                          <div className="cell-sub" title={r.email}>
                            {r.email}
                          </div>
                        )}
                      </td>
                      <td>{r.referred_by || '—'}</td>
                      <td className="nowrap tnum">{fmtDate(r.docs_received_date)}</td>
                      <td className="nowrap">{r.handled_by_name || '—'}</td>
                      {steps.map((s) => {
                        const val = (r as any)[s.key] as string;
                        return (
                          <td key={s.key}>
                            <button
                              type="button"
                              className="cell-btn"
                              disabled={!can('edit')}
                              onClick={(e) =>
                                setPop({
                                  row: r,
                                  step: s.key,
                                  label: s.label,
                                  anchor: e.currentTarget.getBoundingClientRect(),
                                })
                              }
                            >
                              <StatusPill value={val} />
                            </button>
                          </td>
                        );
                      })}
                      <td>
                        {can('edit') && (
                          <button type="button" className="btn ghost sm" onClick={() => setEditRow(r)}>
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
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
              {pop.row.client_name} · {pop.label}
            </div>
            {(meta?.regStepStatuses || []).map((st) => {
              const current = (pop.row as any)[pop.step] === st;
              return (
                <button
                  key={st}
                  type="button"
                  className="opt"
                  aria-checked={current}
                  onClick={() => patchMut.mutate({ id: pop.row.id, body: { [pop.step]: st } })}
                >
                  <StatusPill value={st} />
                  <span className="spacer" />
                  {current && <Check size={14} />}
                </button>
              );
            })}
          </div>
        )}
      </Popover>

      <NewRegistrationModal open={newOpen} onClose={() => setNewOpen(false)} />
      <EditRegistrationModal
        row={editRow}
        onClose={() => setEditRow(null)}
        onSave={(id, body) => patchMut.mutate({ id, body })}
        pending={patchMut.isPending}
      />
    </div>
  );
}

function NewRegistrationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('Private Limited');
  const [docsDate, setDocsDate] = useState('');
  const [handledBy, setHandledBy] = useState('');

  useEffect(() => {
    if (!open) return;
    setName('');
    setEntityType('Private Limited');
    setDocsDate('');
    setHandledBy('');
  }, [open]);

  const mut = useMutation({
    mutationFn: () =>
      api('/dashboards/registrations', {
        method: 'POST',
        body: {
          proposed_name: name,
          entity_type: entityType,
          docs_received_date: docsDate || null,
          handled_by: handledBy ? Number(handledBy) : null,
        },
      }),
    onSuccess: () => {
      toast.success('Registration added');
      qc.invalidateQueries({ queryKey: ['dashboards', 'registrations'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New company registration"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim()} onClick={() => mut.mutate()}>
            Add registration
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="field">
          <label className="req">Proposed entity name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Entity type</label>
            <select className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
              {(meta?.entityTypes || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Handled by</label>
            <select className="input" value={handledBy} onChange={(e) => setHandledBy(e.target.value)}>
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
        <div className="field">
          <label>Date docs received</label>
          <input className="input mono" type="date" value={docsDate} onChange={(e) => setDocsDate(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

function EditRegistrationModal({
  row,
  onClose,
  onSave,
  pending,
}: {
  row: RegistrationRow | null;
  onClose: () => void;
  onSave: (id: number, body: Record<string, unknown>) => void;
  pending: boolean;
}) {
  const { meta } = useAuth();
  const [name, setName] = useState('');
  const [docsDate, setDocsDate] = useState('');
  const [handledBy, setHandledBy] = useState('');
  const [remarks, setRemarks] = useState('');

  useEffect(() => {
    if (!row) return;
    setName(row.proposed_name || '');
    setDocsDate(row.docs_received_date || '');
    setHandledBy(row.handled_by ? String(row.handled_by) : '');
    setRemarks(row.remarks || '');
  }, [row]);

  if (!row) return null;
  return (
    <Modal
      open={!!row}
      onClose={onClose}
      title={`Edit registration · ${row.client_name}`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={pending}
            onClick={() =>
              onSave(row.id, {
                proposed_name: name,
                docs_received_date: docsDate || null,
                handled_by: handledBy ? Number(handledBy) : null,
                remarks: remarks || null,
              })
            }
          >
            Save
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="field">
          <label>Proposed name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Date docs received</label>
            <input className="input mono" type="date" value={docsDate} onChange={(e) => setDocsDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Handled by</label>
            <select className="input" value={handledBy} onChange={(e) => setHandledBy(e.target.value)}>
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
        <div className="field">
          <label>Remarks</label>
          <textarea className="input" rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
