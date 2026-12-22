import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, FileUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import type { ComplianceDashboardResponse, ComplianceItemDef, ComplianceRow } from '../lib/types';
import { AutoMark, EmptyState, ErrorBox, LoadingTable, Modal, PageHead, Pagination, Popover, StatusPill } from '../components/ui';

export function ComplianceDashboardPage() {
  const { meta, can } = useAuth();
  const qc = useQueryClient();
  const [sp] = useSearchParams();

  const [fy, setFy] = useState(sp.get('fy') || '');
  const [qText, setQText] = useState(sp.get('q') || '');
  const [assignedTo, setAssignedTo] = useState('');
  const [stage, setStage] = useState('');
  const [payment, setPayment] = useState('');
  const [entityType, setEntityType] = useState('');
  const [colFilter, setColFilter] = useState<{ item: string; label: string; value: string } | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);

  useEffect(() => {
    setPage(1);
  }, [fy, qText, assignedTo, stage, payment, entityType, colFilter, limit]);

  const [pop, setPop] = useState<{ row: ComplianceRow; item: ComplianceItemDef; anchor: DOMRect } | null>(null);
  const [popExtra, setPopExtra] = useState('');
  const [popNote, setPopNote] = useState('');
  const [metaRow, setMetaRow] = useState<ComplianceRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const q = useQuery({
    queryKey: [
      'dashboards',
      'compliance',
      { fy, q: qText, assigned_to: assignedTo, stage, payment, entity_type: entityType, colFilter, page, limit },
    ],
    queryFn: () =>
      api<ComplianceDashboardResponse & { total: number; page: number; limit: number; pages: number }>(
        `/dashboards/compliance${qs({
          fy: fy || undefined,
          q: qText.trim(),
          assigned_to: assignedTo,
          stage,
          payment,
          entity_type: entityType,
          item: colFilter?.item,
          value: colFilter?.value,
          page,
          limit,
        })}`,
      ),
  });

  const cellMut = useMutation({
    mutationFn: (body: { client_id: number; fy: string; item: string; value: string | null; extra?: string; note?: string }) =>
      api('/dashboards/compliance/cell', { method: 'PUT', body }),
    onSuccess: () => {
      toast.success('Compliance updated');
      qc.invalidateQueries({ queryKey: ['dashboards', 'compliance'] });
      setPop(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const rows = q.data?.rows || [];
  const total = q.data?.total ?? rows.length;
  const pages = q.data?.pages ?? 1;
  const summary = q.data?.summary || {};
  const items = q.data?.items || [];
  const activeFy = q.data?.fy || meta?.trackerFy || '';

  const renderSummaryChips = (key: string, label: string, max = 3) => {
    const counts = summary[key] || {};
    const entries = Object.entries(counts)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, max);
    if (!entries.length) return null;
    return (
      <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
        {entries.map(([val, n]) => {
          const active = colFilter?.item === key && colFilter?.value === val;
          return (
            <button
              key={val}
              type="button"
              className="summary-chip"
              aria-pressed={active}
              title={`Filter ${label} = ${val}`}
              onClick={() =>
                setColFilter((prev) =>
                  prev?.item === key && prev?.value === val ? null : { item: key, label, value: val },
                )
              }
            >
              <b>{n}</b>
              <span>{val === '(blank)' ? 'blank' : val}</span>
            </button>
          );
        })}
      </div>
    );
  };

  const handleExport = async () => {
    try {
      const full = await api<ComplianceDashboardResponse>(
        `/dashboards/compliance${qs({
          fy: fy || undefined,
          q: qText.trim(),
          assigned_to: assignedTo,
          stage,
          payment,
          entity_type: entityType,
          item: colFilter?.item,
          value: colFilter?.value,
          page: 1,
          limit: 10000,
        })}`,
      );
      await downloadExcel(`compliance-${activeFy}`, [
        {
          name: `Accounting ${activeFy}`,
          columns: [
            { key: 'sno', label: 'S.No', type: 'number', width: 8 },
            { key: 'lead_code', label: 'Lead code', width: 15 },
            { key: 'name', label: 'Client name', width: 30 },
            { key: 'referred_by', label: 'Referral', width: 16 },
            { key: 'group', label: 'Group', width: 20 },
            { key: 'entity_type', label: 'Entity type', width: 18 },
            { key: 'assigned_to_name', label: 'Assigned to', width: 16 },
            { key: 'assigned_intern_name', label: 'Intern', width: 16 },
            { key: 'itr_preparer_name', label: 'ITR preparer', width: 16 },
            { key: 'stage', label: 'Client status', width: 15 },
            ...items.map((it) => ({
              key: `cell_${it.key}`,
              label: it.llpLabel ? `${it.label} / ${it.llpLabel}` : it.label,
              width: 18,
            })),
            { key: 'overall', label: 'Overall', width: 18 },
            { key: 'payment_remarks', label: 'Payment remarks', width: 24 },
            { key: 'senior_remarks', label: 'Senior remarks', width: 24 },
            { key: 'client_remarks', label: 'Client remarks', width: 24 },
            { key: 'last_followup_note', label: 'Latest follow-up', width: 30 },
          ],
          rows: full.rows.map((r, idx) => {
            const out: Record<string, unknown> = {
              sno: idx + 1,
              lead_code: r.lead_code,
              name: r.name,
              referred_by: r.referred_by || '',
              group: r.group || '',
              entity_type: r.entity_type,
              assigned_to_name: r.assigned_to_name || '',
              assigned_intern_name: r.assigned_intern_name || '',
              itr_preparer_name: r.itr_preparer_name || '',
              stage: r.stage,
              overall: r.overall || '',
              payment_remarks: r.payment_remarks || '',
              senior_remarks: r.senior_remarks || '',
              client_remarks: r.client_remarks || '',
              last_followup_note: r.last_followup ? `${fmtDate(r.last_followup.at)}: ${r.last_followup.note}` : '',
            };
            for (const it of items) {
              const c = r.cells[it.key];
              out[`cell_${it.key}`] = c?.na ? '–' : c?.value || '';
            }
            return out;
          }),
        },
      ]);
      toast.success(`Exported compliance-${activeFy}.xlsx`);
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  // Group items by group name preserving order
  const groups: { name: string; items: ComplianceItemDef[] }[] = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last && last.name === it.group) last.items.push(it);
    else groups.push({ name: it.group, items: [it] });
  }

  return (
    <div className="page wide stack">
      <PageHead
        title="Annual compliance"
        actions={
          <>
            {can('import') && (
              <button type="button" className="btn" onClick={() => setImportOpen(true)}>
                <FileUp size={14} strokeWidth={1.5} />
                <span>Import Excel</span>
              </button>
            )}
            {can('export') && (
              <button type="button" className="btn" onClick={handleExport} disabled={!rows.length}>
                <Download size={14} strokeWidth={1.5} />
                <span>Export Excel</span>
              </button>
            )}
          </>
        }
      />

      <div className="kpis">
        <button type="button" className="kpi" onClick={() => setColFilter(null)}>
          <div className="v">{total.toLocaleString('en-IN')}</div>
          <div className="k">Clients in FY {activeFy}</div>
        </button>
        {(['Completed', 'ITR only pending', 'Ready to file', 'Pending'] as const).map((st) => (
          <button
            key={st}
            type="button"
            className={`kpi${st === 'Pending' ? ' alert' : st === 'Completed' ? ' auto' : ''}`}
            onClick={() =>
              setColFilter((prev) =>
                prev?.item === 'overall' && prev?.value === st ? null : { item: 'overall', label: 'Overall', value: st },
              )
            }
          >
            <div className="v">{summary.overall?.[st] ?? 0}</div>
            <div className="k">{st}</div>
          </button>
        ))}
      </div>

      <div className="panel">
        <div className="filters">
          <input
            className="input grow"
            placeholder="Search client or lead code…"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
          />
          <select className="input mono" value={fy || activeFy} onChange={(e) => setFy(e.target.value)}>
            {(meta?.fyList || []).map((f) => (
              <option key={f} value={f}>
                FY {f}
              </option>
            ))}
          </select>
          <select className="input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">All staff</option>
            {(meta?.users || []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <select className="input" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">All stages</option>
            {(meta?.clientStages || []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select className="input" value={payment} onChange={(e) => setPayment(e.target.value)}>
            <option value="">All payment statuses</option>
            {(items.find((i) => i.key === 'annual_fee')?.values || []).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <select className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            <option value="">All entity types</option>
            {(meta?.entityTypes || []).map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>

          {colFilter && (
            <span className="active-filter">
              <span>
                {colFilter.label}: <strong>{colFilter.value}</strong>
              </span>
              <button type="button" onClick={() => setColFilter(null)} aria-label="Clear filter">
                <X size={12} />
              </button>
            </span>
          )}
        </div>

        {q.error && (
          <div className="panel-body">
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isLoading ? (
          <LoadingTable cols={10} rows={8} />
        ) : !rows.length ? (
          <EmptyState title="No clients in this compliance view" desc="Try clearing filters or importing an Excel tracker." />
        ) : (
          <>
            <div className="table-wrap" style={{ maxHeight: 'calc(100vh - 280px)' }}>
              <table className="t dense grid-table">
                <thead>
                  <tr className="group-head">
                    <th className="sticky-col" rowSpan={2}>
                      Client ({total.toLocaleString('en-IN')})
                    </th>
                    <th rowSpan={2}>Owner / ITR</th>
                    <th rowSpan={2}>
                      Stage <AutoMark />
                    </th>
                    {groups.map((g) => (
                      <th key={g.name} colSpan={g.items.length} style={{ borderLeft: '1px solid var(--border)' }}>
                        {g.name}
                      </th>
                    ))}
                    <th rowSpan={2} style={{ borderLeft: '1px solid var(--border)' }}>
                      <div>
                        Overall <AutoMark />
                      </div>
                      <div className="row wrap" style={{ gap: 4, marginTop: 4, fontWeight: 400 }}>
                        {Object.entries(summary.overall || {})
                          .filter(([, n]) => n > 0)
                          .map(([val, n]) => (
                            <button
                              key={val}
                              type="button"
                              className="summary-chip"
                              onClick={() =>
                                setColFilter((prev) =>
                                  prev?.item === 'overall' && prev?.value === val
                                    ? null
                                    : { item: 'overall', label: 'Overall', value: val },
                                )
                              }
                            >
                              <b>{n}</b>
                              <span>{val}</span>
                            </button>
                          ))}
                      </div>
                    </th>
                    <th rowSpan={2}>Latest follow-up & remarks</th>
                  </tr>
                  <tr>
                    {items.map((it) => (
                      <th key={it.key} style={{ borderLeft: '1px solid var(--border)', verticalAlign: 'top' }}>
                        <div>{it.llpLabel ? `${it.label} / ${it.llpLabel}` : it.label}</div>
                        {renderSummaryChips(it.key, it.label, 2)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => {
                    const topRemark =
                      r.last_followup
                        ? `${fmtDate(r.last_followup.at)}: ${r.last_followup.note}`
                        : r.senior_remarks || r.client_remarks || r.payment_remarks || '';
                    return (
                      <tr key={r.client_id}>
                        <td className="sticky-col">
                          <div className="cell-title" title={r.name}>
                            <span className="mono faint" style={{ marginRight: 6 }}>
                              {(page - 1) * limit + idx + 1}.
                            </span>
                            <Link className="link" to={`/clients/${r.client_id}`}>
                              {r.name}
                            </Link>
                          </div>
                          <div className="cell-sub">
                            <span className="mono">{r.lead_code}</span> · {r.entity_type}
                          </div>
                        </td>
                        <td>
                          <div className="nowrap">{r.assigned_to_name || '—'}</div>
                          {r.itr_preparer_name && (
                            <div className="cell-sub">ITR: {r.itr_preparer_name}</div>
                          )}
                        </td>
                        <td>
                          <StatusPill value={r.stage} auto={r.stage !== 'Client left'} />
                        </td>
                        {items.map((it) => {
                          const cell = r.cells[it.key];
                          const isDisabled = !can('edit') || cell?.na || it.key === 'kyc';
                          return (
                            <td key={it.key} style={{ borderLeft: '1px solid var(--border)' }}>
                              <button
                                type="button"
                                className="cell-btn"
                                disabled={isDisabled}
                                title={
                                  it.key === 'kyc'
                                    ? 'KYC status is maintained in the client master'
                                    : cell?.extra || undefined
                                }
                                onClick={(e) => {
                                  setPopExtra(cell?.extra || '');
                                  setPopNote('');
                                  setPop({ row: r, item: it, anchor: e.currentTarget.getBoundingClientRect() });
                                }}
                              >
                                <StatusPill
                                  value={cell?.na ? '–' : cell?.value}
                                  na={cell?.na}
                                  auto={cell?.source === 'auto' || cell?.source === 'carried' || cell?.source === 'master'}
                                />
                              </button>
                            </td>
                          );
                        })}
                        <td style={{ borderLeft: '1px solid var(--border)' }}>
                          <StatusPill value={r.overall} auto={r.overall_source === 'auto'} />
                        </td>
                        <td>
                          <div className="row" style={{ gap: 8 }}>
                            <div className="cell-clip small" style={{ maxWidth: 200 }} title={topRemark}>
                              {topRemark || <span className="faint">—</span>}
                            </div>
                            {can('edit') && (
                              <button type="button" className="btn ghost sm" onClick={() => setMetaRow(r)}>
                                Edit
                              </button>
                            )}
                          </div>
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

      {/* Inline Cell Dropdown Popover */}
      <Popover anchor={pop?.anchor || null} onClose={() => setPop(null)}>
        {pop && (
          <div className="stack-sm">
            <div className="small muted" style={{ padding: '4px 8px 0' }}>
              {pop.row.name} ·{' '}
              {pop.row.entity_type === 'LLP' && pop.item.llpLabel ? pop.item.llpLabel : pop.item.label}
            </div>
            <div style={{ maxHeight: 210, overflowY: 'auto' }}>
              {pop.item.values.map((v) => {
                const cur = pop.row.cells[pop.item.key]?.value === v;
                return (
                  <button
                    key={v}
                    type="button"
                    className="opt"
                    aria-checked={cur}
                    onClick={() =>
                      cellMut.mutate({
                        client_id: pop.row.client_id,
                        fy: activeFy,
                        item: pop.item.key,
                        value: v,
                        extra: popExtra.trim() || undefined,
                        note: popNote.trim() || undefined,
                      })
                    }
                  >
                    <StatusPill value={v} />
                    <span className="spacer" />
                    {cur && <Check size={14} />}
                  </button>
                );
              })}
              <button
                type="button"
                className="opt small muted"
                onClick={() =>
                  cellMut.mutate({
                    client_id: pop.row.client_id,
                    fy: activeFy,
                    item: pop.item.key,
                    value: null,
                  })
                }
              >
                Clear value
              </button>
            </div>
            <div style={{ padding: '0 6px 6px' }} className="stack-sm">
              <input
                className="input sm"
                placeholder="SRN / item remark (optional)"
                value={popExtra}
                onChange={(e) => setPopExtra(e.target.value)}
              />
              <input
                className="input sm"
                placeholder="Add dated follow-up note (optional)"
                value={popNote}
                onChange={(e) => setPopNote(e.target.value)}
              />
            </div>
          </div>
        )}
      </Popover>

      <ComplianceMetaModal
        row={metaRow}
        fy={activeFy}
        onClose={() => setMetaRow(null)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['dashboards', 'compliance'] })}
      />

      <ImportComplianceModal
        open={importOpen}
        defaultFy={activeFy}
        onClose={() => setImportOpen(false)}
        onImported={() => qc.invalidateQueries({ queryKey: ['dashboards', 'compliance'] })}
      />
    </div>
  );
}

function ComplianceMetaModal({
  row,
  fy,
  onClose,
  onSaved,
}: {
  row: ComplianceRow | null;
  fy: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { meta } = useAuth();
  const [assignedTo, setAssignedTo] = useState('');
  const [intern, setIntern] = useState('');
  const [itrPrep, setItrPrep] = useState('');
  const [payRem, setPayRem] = useState('');
  const [senRem, setSenRem] = useState('');
  const [cliRem, setCliRem] = useState('');
  const [overallOverride, setOverallOverride] = useState('');
  const [followup, setFollowup] = useState('');

  useEffect(() => {
    if (!row) return;
    setAssignedTo(row.assigned_to ? String(row.assigned_to) : '');
    setIntern(row.assigned_intern ? String(row.assigned_intern) : '');
    setItrPrep(row.itr_preparer ? String(row.itr_preparer) : '');
    setPayRem(row.payment_remarks || '');
    setSenRem(row.senior_remarks || '');
    setCliRem(row.client_remarks || '');
    setOverallOverride(row.overall_source === 'manual' && row.overall ? row.overall : '');
    setFollowup('');
  }, [row]);

  const mut = useMutation({
    mutationFn: async () => {
      await api('/dashboards/compliance/meta', {
        method: 'PUT',
        body: {
          client_id: row!.client_id,
          fy,
          assigned_to: assignedTo ? Number(assignedTo) : null,
          assigned_intern: intern ? Number(intern) : null,
          itr_preparer: itrPrep ? Number(itrPrep) : null,
          payment_remarks: payRem || null,
          senior_remarks: senRem || null,
          client_remarks: cliRem || null,
          overall_override: overallOverride || null,
        },
      });
      if (followup.trim()) {
        await api(`/clients/${row!.client_id}/followups`, {
          method: 'POST',
          body: { fy, topic: 'compliance', note: followup.trim() },
        });
      }
    },
    onSuccess: () => {
      toast.success('Compliance metadata updated');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!row) return null;
  return (
    <Modal
      open={!!row}
      onClose={onClose}
      title={`${row.name} · FY ${fy} owners & remarks`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending} onClick={() => mut.mutate()}>
            Save
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g3">
          <div className="field">
            <label>Assigned to</label>
            <select className="input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || []).filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Assigned intern</label>
            <select className="input" value={intern} onChange={(e) => setIntern(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || []).filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>ITR preparer</label>
            <select className="input" value={itrPrep} onChange={(e) => setItrPrep(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || []).filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label>Overall status override (leave Auto unless overriding)</label>
          <select className="input" value={overallOverride} onChange={(e) => setOverallOverride(e.target.value)}>
            <option value="">Auto (derived from items)</option>
            {(meta?.overallStatuses || []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Payment remarks</label>
          <input className="input" value={payRem} onChange={(e) => setPayRem(e.target.value)} />
        </div>
        <div className="field">
          <label>Senior remarks</label>
          <input className="input" value={senRem} onChange={(e) => setSenRem(e.target.value)} />
        </div>
        <div className="field">
          <label>Client remarks</label>
          <input className="input" value={cliRem} onChange={(e) => setCliRem(e.target.value)} />
        </div>
        <div className="field">
          <label>Add dated follow-up entry</label>
          <input className="input" value={followup} onChange={(e) => setFollowup(e.target.value)} placeholder="e.g., Called director – bank statement promised tomorrow" />
        </div>
      </div>
    </Modal>
  );
}

function ImportComplianceModal({
  open,
  defaultFy,
  onClose,
  onImported,
}: {
  open: boolean;
  defaultFy: string;
  onClose: () => void;
  onImported: () => void;
}) {
  const { meta } = useAuth();
  const [fy, setFy] = useState(defaultFy);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  // picks for unmapped sheet values: "itemKey|raw text" -> standard value
  const [picks, setPicks] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setFy(defaultFy);
      setFile(null);
      setPreview(null);
      setPicks({});
    }
  }, [open, defaultFy]);

  const runImport = useMutation({
    mutationFn: (dryRun: boolean) => {
      const fd = new FormData();
      fd.append('file', file!);
      fd.append('fy', fy);
      fd.append('dry_run', dryRun ? 'true' : 'false');
      return api('/excel/import/compliance', { method: 'POST', formData: fd });
    },
    onSuccess: (res, dryRun) => {
      if (dryRun) {
        setPreview(res);
        setPicks({});
      } else {
        toast.success(`Imported ${res.rows} rows (${res.created} created, ${res.matched} matched)`);
        onImported();
        onClose();
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveMappings = useMutation({
    mutationFn: () => {
      const mappings: Record<string, Record<string, string>> = {};
      for (const [k, v] of Object.entries(picks)) {
        if (!v) continue;
        const i = k.indexOf('|');
        (mappings[k.slice(0, i)] ??= {})[k.slice(i + 1)] = v;
      }
      return api('/excel/status-mappings', { method: 'PUT', body: { mappings } });
    },
    onSuccess: () => {
      toast.success('Mappings saved. Preview refreshed.');
      runImport.mutate(true);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const itemDefs = new Map((meta?.complianceItems || []).map((i) => [i.key, i]));
  const unmappedRows: { key: string; label: string; raw: string; count: number; values: string[] }[] = Object.entries(
    (preview?.unmapped || {}) as Record<string, Record<string, number>>,
  ).flatMap(([key, vals]) =>
    Object.entries(vals).map(([raw, count]) => ({
      key,
      label: itemDefs.get(key)?.label || key,
      raw,
      count,
      values: itemDefs.get(key)?.values || [],
    })),
  );
  const pickedCount = Object.values(picks).filter(Boolean).length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import Compliance Tracker (.xlsx)"
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {preview && (
            <button
              type="button"
              className="btn primary"
              disabled={runImport.isPending}
              onClick={() => runImport.mutate(false)}
            >
              Confirm & Import {preview.rows} rows
            </button>
          )}
        </>
      }
    >
      <div className="stack-sm">
        <div className="callout">
          Upload <span className="mono">Compliance_Dash_board.xlsx</span>. Free-text statuses (e.g. "done", "Not need", "DOCS COLLECTED") are mapped automatically to standard dropdown values, remarks split into dated follow-up entries, and IT/GST credentials encrypted into Client Master.
        </div>
        <div className="grid g2">
          <div className="field">
            <label className="req">Financial year</label>
            <select className="input mono" value={fy} onChange={(e) => setFy(e.target.value)}>
              {(meta?.fyList || []).map((f) => (
                <option key={f} value={f}>
                  FY {f}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="req">Excel file (.xlsx)</label>
            <input
              className="input"
              type="file"
              accept=".xlsx"
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setPreview(null);
              }}
            />
          </div>
        </div>
        <div>
          <button
            type="button"
            className="btn"
            disabled={!file || runImport.isPending}
            onClick={() => runImport.mutate(true)}
          >
            Preview mapping (Dry run)
          </button>
        </div>

        {preview && (
          <div className="panel" style={{ padding: 12 }}>
            <div className="stack-sm">
              <div className="row wrap">
                <strong>Sheet: {preview.sheet}</strong>
                <span className="pill">{preview.rows} rows</span>
                <span className="pill good">{preview.created} new clients</span>
                <span className="pill info">{preview.matched} matched</span>
                <span className="pill">{preview.cells} cells</span>
              </div>
              {preview.errors?.length > 0 && (
                <div className="callout warn">{preview.errors.join(' ')}</div>
              )}
              {unmappedRows.length > 0 && (
                <div className="stack-sm">
                  <div className="small">
                    <strong>{unmappedRows.length} sheet values have no standard status yet.</strong> Unless you map them they import
                    as blank, with the original text kept in remarks. Mappings are saved and reused for future imports.
                  </div>
                  <div className="table-wrap" style={{ maxHeight: 280 }}>
                    <table className="t">
                      <thead>
                        <tr>
                          <th>Column</th>
                          <th>Text in sheet</th>
                          <th style={{ textAlign: 'right' }}>Cells</th>
                          <th>Map to</th>
                        </tr>
                      </thead>
                      <tbody>
                        {unmappedRows.map((r) => {
                          const k = `${r.key}|${r.raw}`;
                          return (
                            <tr key={k}>
                              <td>{r.label}</td>
                              <td className="mono" title={r.raw}>{r.raw}</td>
                              <td style={{ textAlign: 'right' }}>{r.count}</td>
                              <td>
                                <select
                                  className="input sm"
                                  aria-label={`Map "${r.raw}" in ${r.label}`}
                                  value={picks[k] || ''}
                                  onChange={(e) => setPicks((p) => ({ ...p, [k]: e.target.value }))}
                                >
                                  <option value="">Leave blank (keep in remarks)</option>
                                  {r.values.map((v) => (
                                    <option key={v} value={v}>
                                      {v}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="btn"
                      disabled={!pickedCount || saveMappings.isPending || runImport.isPending}
                      onClick={() => saveMappings.mutate()}
                    >
                      Save {pickedCount || ''} mapping{pickedCount === 1 ? '' : 's'} & refresh preview
                    </button>
                  </div>
                </div>
              )}
              {Object.keys(preview.unknown_users || {}).length > 0 && (
                <div className="small muted">
                  Unrecognised staff names: {Object.keys(preview.unknown_users).join(', ')}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
