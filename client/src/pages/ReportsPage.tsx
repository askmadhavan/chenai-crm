import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Play, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, downloadExcel } from '../lib/api';
import { useAuth } from '../lib/auth';
import { EmptyState, ErrorBox, LoadingTable, Modal, PageHead } from '../components/ui';

interface DatasetDef { key: string; label: string; dateLabel: string; dims: { key: string; label: string }[]; measures: { key: string; label: string; money: boolean; pct: boolean }[] }
interface Column { key: string; label: string; kind: 'dim' | 'measure'; money?: boolean; pct?: boolean }
interface Result { columns: Column[]; rows: Record<string, any>[]; totals: Record<string, number | null>; dataset: string }
interface Config { dataset: string; group_by: string[]; measures: string[]; range: string; from?: string; to?: string; sort: 'group' | 'value' }
interface Saved { id: number; name: string; config: Config; owner_name: string; user_id: number; shared: number; schedule: string | null; recipients: string | null }

const RANGES: { key: string; label: string }[] = [
  { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' }, { key: 'this_fy', label: 'This financial year' },
  { key: 'last_fy', label: 'Last financial year' }, { key: 'all', label: 'All dates' }, { key: 'custom', label: 'Custom…' },
];
function resolveRange(c: Config) {
  const now = new Date(); const iso = (d: Date) => d.toISOString().slice(0, 10);
  const y = now.getFullYear(), m = now.getMonth(), t = iso(now);
  switch (c.range) {
    case 'this_month': return { from: iso(new Date(Date.UTC(y, m, 1))), to: t };
    case 'last_month': return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
    case 'this_fy': { const s = m >= 3 ? y : y - 1; return { from: `${s}-04-01`, to: t }; }
    case 'last_fy': { const s = (m >= 3 ? y : y - 1) - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` }; }
    case 'custom': return { from: c.from, to: c.to };
    default: return {};
  }
}
const fmt = (c: Column, v: any) => v == null ? '—' : c.money ? '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }) : c.pct ? `${v}%` : typeof v === 'number' ? v.toLocaleString('en-IN') : String(v);

export function ReportsPage() {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const cat = useQuery({ queryKey: ['reports', 'catalog'], queryFn: () => api<{ datasets: DatasetDef[] }>('/reports/catalog') });
  const saved = useQuery({ queryKey: ['reports', 'saved'], queryFn: () => api<{ rows: Saved[] }>('/reports/saved') });
  const [cfg, setCfg] = useState<Config | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [activeSaved, setActiveSaved] = useState<Saved | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const ds = cat.data?.datasets.find((d) => d.key === cfg?.dataset);

  useEffect(() => {
    if (cat.data && !cfg) {
      const d = cat.data.datasets[0];
      setCfg({ dataset: d.key, group_by: [d.dims[0].key], measures: [d.measures[0].key], range: 'this_fy', sort: 'group' });
    }
  }, [cat.data, cfg]);

  const runMut = useMutation({
    mutationFn: (c: Config) => api<Result>('/reports/run', { method: 'POST', body: { ...c, ...resolveRange(c) } }),
    onSuccess: setResult,
    onError: (e: Error) => toast.error(e.message),
  });
  const run = (c = cfg) => c && runMut.mutate(c);
  useEffect(() => { if (cfg && !result && !runMut.isPending) run(); /* first load */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg?.dataset]);

  const del = useMutation({
    mutationFn: (id: number) => api(`/reports/saved/${id}`, { method: 'DELETE' }),
    onSuccess: () => { setActiveSaved(null); qc.invalidateQueries({ queryKey: ['reports', 'saved'] }); },
  });

  const setDataset = (key: string) => {
    const d = cat.data!.datasets.find((x) => x.key === key)!;
    const next = { ...cfg!, dataset: key, group_by: [d.dims[0].key], measures: [d.measures[0].key] };
    setCfg(next); setActiveSaved(null); run(next);
  };
  const toggleMeasure = (k: string) => setCfg((c) => c && ({ ...c, measures: c.measures.includes(k) ? c.measures.filter((x) => x !== k) : [...c.measures, k].slice(0, 6) }));
  const firstMeasure = result?.columns.find((c) => c.kind === 'measure');
  const max = useMemo(() => (result && firstMeasure ? Math.max(1, ...result.rows.map((r) => Number(r[firstMeasure.key]) || 0)) : 1), [result, firstMeasure]);

  const exportXlsx = () => result && downloadExcel(activeSaved?.name || 'report', [{
    name: 'Report', columns: result.columns.map((c) => ({ key: c.key, label: c.label, width: c.kind === 'dim' ? 30 : 16, type: c.kind === 'measure' ? 'number' : 'text' })),
    rows: result.rows,
  }]).catch((e) => toast.error(e.message));

  if (cat.error) return <div className="page"><ErrorBox error={cat.error} /></div>;
  if (!cfg || !ds) return <div className="page"><LoadingTable cols={4} rows={6} /></div>;

  return (
    <div className="page stack">
      <PageHead title="Reports" actions={<>
        {can('export') && <button type="button" className="btn" disabled={!result?.rows.length} onClick={exportXlsx}><Download size={15} /> Excel</button>}
        <button type="button" className="btn" onClick={() => setSaveOpen(true)}><Save size={15} /> {activeSaved ? 'Save changes' : 'Save report'}</button>
      </>} />

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 260px) minmax(0, 1fr)', alignItems: 'start' }} data-report-grid>
        <div className="stack">
          <div className="panel">
            <div className="panel-head"><h2>Saved reports</h2></div>
            {!saved.data?.rows.length ? <div className="panel-body small muted">Save a report to reuse it or email it weekly or monthly.</div> : (
              <ul className="nav" style={{ padding: 8 }}>
                {saved.data.rows.map((s) => (
                  <li key={s.id} className="row" style={{ gap: 4 }}>
                    <button type="button" className="cell-btn" style={{ flex: 1, textAlign: 'left', padding: '6px 8px', fontWeight: activeSaved?.id === s.id ? 600 : 400 }}
                      onClick={() => { const c: Config = { ...s.config, range: s.config.range || 'all', sort: s.config.sort || 'group' }; setCfg(c); setActiveSaved(s); run(c); }}>
                      {s.name}
                      <div className="small muted">{s.schedule ? `Emailed ${s.schedule}` : s.shared ? `Shared · ${s.owner_name}` : 'Private'}</div>
                    </button>
                    {(s.user_id === user?.id || user?.role === 'admin') && (
                      <button type="button" className="btn ghost sm icon" aria-label="Delete report" onClick={() => del.mutate(s.id)}><Trash2 size={13} /></button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="panel">
            <div className="panel-body stack-sm">
              <div className="grid g4">
                <div className="field">
                  <label>Data</label>
                  <select className="input" value={cfg.dataset} onChange={(e) => setDataset(e.target.value)}>
                    {cat.data!.datasets.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Group by</label>
                  <select className="input" value={cfg.group_by[0]} onChange={(e) => setCfg({ ...cfg, group_by: [e.target.value, ...cfg.group_by.slice(1).filter((g) => g !== e.target.value)] })}>
                    {ds.dims.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>Then by (optional)</label>
                  <select className="input" value={cfg.group_by[1] || ''} onChange={(e) => setCfg({ ...cfg, group_by: e.target.value ? [cfg.group_by[0], e.target.value] : [cfg.group_by[0]] })}>
                    <option value="">—</option>
                    {ds.dims.filter((d) => d.key !== cfg.group_by[0]).map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>{ds.dateLabel}</label>
                  <select className="input" value={cfg.range} onChange={(e) => setCfg({ ...cfg, range: e.target.value })}>
                    {RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                  </select>
                </div>
              </div>
              {cfg.range === 'custom' && (
                <div className="grid g4">
                  <div className="field"><label>From</label><input className="input" type="date" value={cfg.from || ''} onChange={(e) => setCfg({ ...cfg, from: e.target.value })} /></div>
                  <div className="field"><label>To</label><input className="input" type="date" value={cfg.to || ''} onChange={(e) => setCfg({ ...cfg, to: e.target.value })} /></div>
                </div>
              )}
              <div className="field">
                <label>Measures</label>
                <div className="row wrap">
                  {ds.measures.map((m) => (
                    <label key={m.key} className="check" style={{ marginRight: 12 }}>
                      <input type="checkbox" checked={cfg.measures.includes(m.key)} onChange={() => toggleMeasure(m.key)} /> <span>{m.label}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="row">
                <div className="seg">
                  <button type="button" aria-pressed={cfg.sort === 'group'} onClick={() => setCfg({ ...cfg, sort: 'group' })}>Sort by group</button>
                  <button type="button" aria-pressed={cfg.sort === 'value'} onClick={() => setCfg({ ...cfg, sort: 'value' })}>Largest first</button>
                </div>
                <div className="spacer" />
                <button type="button" className="btn primary" disabled={runMut.isPending || !cfg.measures.length} onClick={() => run()}><Play size={14} /> Run</button>
              </div>
            </div>
          </div>

          <div className="panel">
            {runMut.isPending && !result ? <LoadingTable cols={3} rows={8} /> : !result?.rows.length ? (
              <EmptyState title="No data for these settings" desc="Try a wider date range or a different grouping." />
            ) : (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      {result.columns.map((c) => <th key={c.key} className={c.kind === 'measure' ? 'num' : ''}>{c.label}</th>)}
                      {firstMeasure && <th style={{ width: '24%' }} aria-label="Bar" />}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r, i) => (
                      <tr key={i}>
                        {result.columns.map((c) => <td key={c.key} className={c.kind === 'measure' ? 'num' : ''}>{c.kind === 'dim' ? <span className="cell-clip">{fmt(c, r[c.key])}</span> : fmt(c, r[c.key])}</td>)}
                        {firstMeasure && (
                          <td>
                            <div className="bar-track" style={{ height: 8, background: 'var(--ground)', borderRadius: 4 }}>
                              <div className="bar-fill" style={{ width: `${Math.max(0, (Number(r[firstMeasure.key]) || 0) / max) * 100}%`, height: 8, background: 'var(--primary)', borderRadius: 4 }} />
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      {result.columns.map((c, i) => <th key={c.key} className={c.kind === 'measure' ? 'num' : ''}>{i === 0 ? `Total · ${result.rows.length} rows` : c.kind === 'measure' ? fmt(c, result.totals[c.key]) : ''}</th>)}
                      {firstMeasure && <th />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      <SaveReportModal open={saveOpen} onClose={() => setSaveOpen(false)} cfg={cfg} existing={activeSaved}
        onSaved={(s) => { setActiveSaved(s); qc.invalidateQueries({ queryKey: ['reports', 'saved'] }); }} />
    </div>
  );
}

function SaveReportModal({ open, onClose, cfg, existing, onSaved }: { open: boolean; onClose: () => void; cfg: Config; existing: Saved | null; onSaved: (s: Saved) => void }) {
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [schedule, setSchedule] = useState('');
  const [recipients, setRecipients] = useState('');
  useEffect(() => {
    if (!open) return;
    setName(existing?.name || ''); setShared(!!existing?.shared); setSchedule(existing?.schedule || ''); setRecipients(existing?.recipients || '');
  }, [open, existing]);
  const config = { dataset: cfg.dataset, group_by: cfg.group_by, measures: cfg.measures, sort: cfg.sort, range: cfg.range, ...(cfg.range === 'custom' ? { from: cfg.from, to: cfg.to } : {}) };
  const save = useMutation({
    mutationFn: async () => {
      const body = { name, shared, schedule: schedule || null, recipients, config };
      if (existing) { await api(`/reports/saved/${existing.id}`, { method: 'PATCH', body }); return { ...existing, ...body, schedule: schedule || null, shared: shared ? 1 : 0 } as Saved; }
      const r = await api<{ id: number }>('/reports/saved', { method: 'POST', body });
      return { id: r.id, ...body, schedule: schedule || null, shared: shared ? 1 : 0 } as unknown as Saved;
    },
    onSuccess: (s) => { toast.success('Report saved'); onSaved(s); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Modal open={open} onClose={onClose} title={existing ? 'Save report' : 'Save as new report'}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>Save</button></>}>
      <div className="stack-sm">
        <div className="field"><label className="req">Name</label><input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
        <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> <span>Share with all staff (each person sees only data they are allowed to see)</span></label>
        <div className="grid g2">
          <div className="field">
            <label>Email it</label>
            <select className="input" value={schedule} onChange={(e) => setSchedule(e.target.value)}>
              <option value="">Never</option><option value="weekly">Every Monday (last 7 days)</option><option value="monthly">On the 1st (last month)</option>
            </select>
          </div>
          <div className="field"><label className={schedule ? 'req' : ''}>Recipients</label><input className="input" disabled={!schedule} value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="partner@firm.in, ..." /></div>
        </div>
      </div>
    </Modal>
  );
}
