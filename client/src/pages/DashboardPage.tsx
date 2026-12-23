import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronRight, EyeOff, GripVertical, LayoutGrid, Plus, RefreshCw, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtMonth, isOverdue } from '../lib/format';
import { ErrorBox, PageHead, StatusPill } from '../components/ui';
import { TaskFormModal } from '../components/TaskFormModal';
import { TaskDrawer } from '../components/TaskDrawer';

/*
 * Overview — the one dashboard: "Is work, filing and money on track, and what do I act on today?"
 * Firm-wide figures (GET /api/insights) and the signed-in user's own queue (GET /api/overview) on one screen.
 * Style: accent ladder. The brand blue at full strength only on data marks; its pale tints carry areas;
 * red only on what is at risk (overdue, not filed). One divided KPI strip, sorted bar lists, thin rings
 * with their values in a table, 1px borders and no resting shadows.
 */

// ---------- data contract (GET /api/insights) ----------
interface LabelValue { label: string; value: number }
interface Insights {
  today: string;
  billing: boolean;
  clients: { active: number; left: number; gst: number; kyc_pending: number; new30: number; mix: LabelValue[] };
  leads: { total: number; new: number; assigned: number; converted: number; dropped: number; last30: number; sources: LabelValue[] };
  tasks: {
    open: number; overdue: number; due_week: number; done30: number; on_time: number | null;
    by_status: (LabelValue & { overdue: number })[];
    workload: { id: number; name: string; open: number; overdue: number }[];
  };
  money: {
    not_invoiced: number; not_invoiced_n: number; pending: number; pending_n: number; paid: number; paid_n: number;
    receivables: null | { total: number; buckets: LabelValue[] };
  };
  gst: { fy: string; months: { month: string; filed: number; tax_pending: number; not_filed: number }[] };
  compliance: {
    fy: string; total: number; completed: number; ready: number; itr_only: number; pending: number; fee_unpaid: number;
    items: { key: string; label: string; open: number; applicable: number }[];
  };
  registrations_open: number;
  attention: { key: string; tone: 'bad' | 'warn' | 'info' | 'neutral'; count: number; amount?: number; month?: string; label: string; to: string }[];
}

interface Personal {
  mine: { id: number; reference_no: string; nature_of_work: string; status: string; due_date: string | null; client_name: string; lead_code: string }[];
  newLeads: { id: number; lead_code: string; name: string; source: string; service_required: string | null; created_at: string }[];
}
type TeamTask = Personal['mine'][number] & { assignee_name: string | null };

// ---------- format ----------
const inr = (v: number) => '₹' + Math.round(v).toLocaleString('en-IN');
/** Indian compact money: ₹57,000 · ₹1.2L · ₹3.4Cr */
function inrShort(v: number) {
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(v >= 1e8 ? 0 : 1).replace(/\.0$/, '')}Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(v >= 1e6 ? 0 : 1).replace(/\.0$/, '')}L`;
  return inr(v);
}
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const num = (v: number) => v.toLocaleString('en-IN');

// the ladder: one hue, full on marks, tints for secondary parts; red only for risk; grey for "not yet"
const V = {
  ink: 'var(--viz-accent)',
  t1: 'var(--viz-accent-2)',
  t2: 'var(--viz-accent-3)',
  risk: 'var(--viz-risk)',
  none: 'var(--viz-none)',
};

/** Width of an element, kept current on resize, so SVG charts draw at true pixel size. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size.w, size.h] as const;
}

// ---------- tooltip: a plain box, label and value per line ----------
type TipContent = { title: string; rows: { label: string; value: string; color?: string }[] };
const TipCtx = React.createContext<{ show: (e: React.MouseEvent | React.FocusEvent, c: TipContent) => void; hide: () => void }>({ show: () => {}, hide: () => {} });

function TipLayer({ children }: { children: React.ReactNode }) {
  const [tip, setTip] = useState<{ x: number; y: number; c: TipContent } | null>(null);
  const show = useCallback((e: React.MouseEvent | React.FocusEvent, c: TipContent) => {
    let x: number, y: number;
    if ('clientX' in e && e.clientX) { x = e.clientX; y = e.clientY; }
    else { const r = (e.currentTarget as Element).getBoundingClientRect(); x = r.left + r.width / 2; y = r.top; }
    setTip({ x, y, c });
  }, []);
  const hide = useCallback(() => setTip(null), []);
  useEffect(() => {
    if (!tip) return;
    const off = () => setTip(null);
    window.addEventListener('scroll', off, true);
    return () => window.removeEventListener('scroll', off, true);
  }, [tip]);
  return (
    <TipCtx.Provider value={{ show, hide }}>
      {children}
      {tip && (
        <div className="ix-tip" role="tooltip" style={{ left: Math.min(tip.x + 12, window.innerWidth - 228), top: Math.max(8, tip.y - 10) }}>
          <div className="ix-tip-title">{tip.c.title}</div>
          {tip.c.rows.map((r) => (
            <div key={r.label} className="ix-tip-row">
              {r.color && <span className="ix-dot" style={{ background: r.color }} />}
              <span>{r.label}</span>
              <b>{r.value}</b>
            </div>
          ))}
        </div>
      )}
    </TipCtx.Provider>
  );
}
const useTip = () => React.useContext(TipCtx);
function tipProps(t: ReturnType<typeof useTip>, c: TipContent) {
  return {
    tabIndex: 0,
    onMouseMove: (e: React.MouseEvent) => t.show(e, c),
    onMouseLeave: t.hide,
    onFocus: (e: React.FocusEvent) => t.show(e, c),
    onBlur: t.hide,
    'aria-label': `${c.title}: ${c.rows.map((r) => `${r.label} ${r.value}`).join(', ')}`,
  };
}

// ---------- building blocks ----------
function Card({ title, desc, to, link = 'View all', right, children, className = '' }: {
  title: string; desc?: string; to?: string; link?: string; right?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={`ix-card ${className}`}>
      <header className="ix-card-head">
        <div className="ix-card-titles">
          <h2>{title}</h2>
          {desc && <p>{desc}</p>}
        </div>
        {right}
        {to && <Link className="ix-link" to={to}>{link}</Link>}
      </header>
      <div className="ix-card-body">{children}</div>
    </section>
  );
}

function Dots({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="ix-dots" aria-hidden="true">
      {items.map((i) => <li key={i.label}><span className="ix-dot" style={{ background: i.color }} />{i.label}</li>)}
    </ul>
  );
}

/**
 * Sorted bar list: a label line, then a 10px bar with no track and the value just past its end.
 * `risk` is drawn first in red (e.g. the overdue part of a workload).
 */
function BarList({ rows, max, fmt = num, to }: {
  rows: { key: string; label: React.ReactNode; value: number; risk?: number; tip: string; sub?: string }[];
  max?: number; fmt?: (v: number) => string; to?: (k: string) => string;
}) {
  const t = useTip();
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="ix-bars">
      {rows.map((r) => {
        const risk = r.risk ?? 0;
        const w = (r.value / m) * 100;
        const inner = (
          <>
            <span className="ix-bar-label" title={typeof r.label === 'string' ? r.label : undefined}>{r.label}</span>
            <div className="ix-bar-line">
              <div className="ix-bar" style={{ width: `${w}%` }}
                {...tipProps(t, {
                  title: r.tip,
                  rows: r.risk !== undefined
                    ? [{ label: 'Overdue', value: num(risk), color: V.risk }, { label: 'On track', value: num(r.value - risk), color: V.ink }]
                    : [{ label: 'Value', value: fmt(r.value), color: V.ink }],
                })}>
                {risk > 0 && <span style={{ flexGrow: risk, background: V.risk }} />}
                {r.value - risk > 0 && <span style={{ flexGrow: r.value - risk, background: V.ink }} />}
              </div>
            </div>
            <span className="ix-bar-val tnum">
              {fmt(r.value)}
              {risk > 0 && <span className="ix-risk-ink"> · {num(risk)}</span>}
              {r.sub && <span className="ix-bar-sub"> {r.sub}</span>}
            </span>
          </>
        );
        return to
          ? <Link key={r.key} to={to(r.key)} className="ix-bar-row">{inner}</Link>
          : <div key={r.key} className="ix-bar-row">{inner}</div>;
      })}
    </div>
  );
}

function arc(c: number, R: number, a0: number, a1: number) {
  const p = (a: number) => `${(c + R * Math.cos(a)).toFixed(2)},${(c + R * Math.sin(a)).toFixed(2)}`;
  return `M${p(a0)}A${R},${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`;
}

/** Thin ring (no slice labels), total in the centre, and a legend that is a table with the values. */
function Ring({ parts, center, centerSub, title, fmt = num, size = 132, stroke = 10, vertical = false }: {
  parts: { label: string; value: number; color: string }[]; center: string; centerSub: string; title: string;
  fmt?: (v: number) => string; size?: number; stroke?: number; vertical?: boolean;
}) {
  const t = useTip();
  const total = parts.reduce((a, p) => a + p.value, 0);
  const c = size / 2, R = c - stroke / 2;
  const live = parts.filter((p) => p.value > 0);
  const gap = live.length > 1 ? 0.04 : 0; // radians of white between segments
  let a = -Math.PI / 2;
  return (
    <div className={`ix-ring${vertical ? ' vertical' : ''}`}>
      <div className="ix-ring-fig" style={{ width: size, height: size }}>
        <svg width={size} height={size} role="img" aria-label={`${title}: ${parts.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}`}>
          {!total && <circle cx={c} cy={c} r={R} fill="none" stroke="var(--viz-none)" strokeWidth={stroke} />}
          {live.map((p) => {
            const sweep = (p.value / total) * Math.PI * 2;
            const a0 = a + gap / 2;
            const a1 = Math.max(a0 + 0.002, a + sweep - gap / 2 - (live.length === 1 ? 0.0001 : 0));
            a += sweep;
            return (
              <path key={p.label} d={arc(c, R, a0, a1)} fill="none" stroke={p.color} strokeWidth={stroke}
                className="ix-seg" {...tipProps(t, { title, rows: [{ label: p.label, value: `${fmt(p.value)} · ${pct(p.value, total)}%`, color: p.color }] })} />
            );
          })}
        </svg>
        <div className="ix-ring-center">
          <b className="tnum">{center}</b>
          <span>{centerSub}</span>
        </div>
      </div>
      <table className="ix-legend">
        <tbody>
          {parts.map((p) => (
            <tr key={p.label}>
              <td><span className="ix-dot" style={{ background: p.color }} />{p.label}</td>
              <td className="num">{fmt(p.value)}</td>
              <td className="num ix-faint">{pct(p.value, total)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function niceStep(max: number) {
  const raw = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
function roundTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return '';
  r = Math.min(r, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Monthly GST returns: filed in the brand hue, tax pending in its tint, not filed in red; 2px seams. */
function GstColumns({ months }: { months: Insights['gst']['months'] }) {
  const t = useTip();
  // the plot fills its card, so a taller neighbour in the row never leaves a blank band under the chart
  const [ref, w, boxH] = useWidth<HTMLDivElement>();
  const h = Math.max(200, boxH), padL = 26, padB = 22, padT = 22;
  const max = Math.max(1, ...months.map((m) => m.filed + m.tax_pending + m.not_filed));
  const step = niceStep(max);
  const top = Math.ceil((max + 0.0001) / step) * step;
  const plotH = h - padB - padT;
  const band = months.length ? (w - padL) / months.length : 0;
  const bw = Math.min(28, band * 0.5);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const ticks: number[] = [];
  for (let v = step; v <= top; v += step) ticks.push(v);
  return (
    <div ref={ref} className="ix-plot">
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label="GST returns per month: filed, tax payment pending, not filed">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={w} y1={y(v)} y2={y(v)} stroke="var(--viz-grid)" strokeWidth={1} />
              <text x={0} y={y(v) + 4} className="ix-tick">{v}</text>
            </g>
          ))}
          <text x={0} y={y(0) + 4} className="ix-tick">0</text>
          {months.map((m, i) => {
            const cx = padL + band * i + band / 2;
            const total = m.filed + m.tax_pending + m.not_filed;
            const segs = [
              { label: 'Filed', v: m.filed, color: V.ink },
              { label: 'Tax payment pending', v: m.tax_pending, color: V.t2 },
              { label: 'Not filed', v: m.not_filed, color: V.risk },
            ].filter((s) => s.v > 0);
            let acc = 0;
            const last = i === months.length - 1;
            return (
              <g key={m.month} className="ix-col"
                {...tipProps(t, {
                  title: `${fmtMonth(m.month)} · ${pct(m.filed, total)}% filed`,
                  rows: [
                    { label: 'Filed', value: num(m.filed), color: V.ink },
                    { label: 'Tax payment pending', value: num(m.tax_pending), color: V.t2 },
                    { label: 'Not filed', value: num(m.not_filed), color: V.risk },
                  ],
                })}>
                <rect x={cx - band / 2} y={padT} width={band} height={plotH} className="ix-col-hit" />
                {segs.map((s, si) => {
                  const y0 = y(acc), y1 = y(acc + s.v);
                  acc += s.v;
                  const isTop = si === segs.length - 1;
                  const hh = Math.max(0, y0 - y1 - (si > 0 ? 2 : 0));
                  return isTop
                    ? <path key={s.label} d={roundTop(cx - bw / 2, y1, bw, hh, 3)} fill={s.color} />
                    : <rect key={s.label} x={cx - bw / 2} y={y1} width={bw} height={hh} fill={s.color} />;
                })}
                {last && <text x={cx} y={y(total) - 8} textAnchor="middle" className="ix-tick ix-tick-strong">{pct(m.filed, total)}% filed</text>}
                <text x={cx} y={h - 6} textAnchor="middle" className={`ix-tick${last ? ' ix-tick-strong' : ''}`}>
                  {band < 44 ? fmtMonth(m.month).slice(0, 1) : fmtMonth(m.month).split(' ')[0]}
                </text>
              </g>
            );
          })}
          <line x1={padL} x2={w} y1={y(0)} y2={y(0)} stroke="var(--viz-base)" strokeWidth={1} />
        </svg>
      )}
    </div>
  );
}

// ---------- page ----------
export function DashboardPage() {
  const { meta, can, isAdmin } = useAuth();
  const nav = useNavigate();
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [taskId, setTaskId] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ['insights'], queryFn: () => api<Insights>('/insights'), staleTime: 60_000 });
  const me = useQuery({ queryKey: ['overview'], queryFn: () => api<Personal>('/overview') });
  // With nothing of their own open, a manager's most useful queue is the team's overdue work.
  const teamMode = !!me.data && !me.data.mine?.length && can('view_all');
  const team = useQuery({
    queryKey: ['overview-team-overdue'],
    queryFn: () => api<{ rows: TeamTask[]; total: number }>('/tasks?overdue=1&sort=due&limit=6'),
    enabled: teamMode,
  });
  const d = q.data;
  const stamp = q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : null;
  const refresh = () => { q.refetch(); me.refetch(); if (teamMode) team.refetch(); };

  const queue = {
    team: teamMode,
    rows: (teamMode ? team.data?.rows : me.data?.mine) ?? [],
    total: teamMode ? team.data?.total ?? 0 : me.data?.mine?.length ?? 0,
    loading: me.isLoading || (teamMode && team.isLoading),
    today: meta?.today,
  };

  return (
    <TipLayer>
      <div className="page ix">
        {isAdmin && !meta?.demo && <SetupBanner />}
        <PageHead
          crumbs={[]}
          title="Overview"
          sub={d ? finding(d) : undefined}
          actions={
            <div className="ix-stamp">
              {stamp && <span>Updated {stamp}</span>}
              <button type="button" className="btn ghost" onClick={refresh} disabled={q.isFetching} aria-label="Refresh">
                <RefreshCw size={14} strokeWidth={1.5} className={q.isFetching ? 'ix-spin' : undefined} />
              </button>
              <button type="button" className={`btn${editing ? ' primary' : ''}`} onClick={() => setEditing((v) => !v)} aria-pressed={editing}>
                {editing ? <Check size={14} strokeWidth={1.75} /> : <LayoutGrid size={14} strokeWidth={1.5} />}
                <span>{editing ? 'Done' : 'Customize'}</span>
              </button>
              {!editing && can('create') && (
                <>
                  <button type="button" className="btn" onClick={() => nav('/leads?new=1')}>
                    <Plus size={14} strokeWidth={1.5} /><span>New lead</span>
                  </button>
                  <button type="button" className="btn primary" onClick={() => setNewTaskOpen(true)}>
                    <Plus size={14} strokeWidth={1.75} /><span>New task</span>
                  </button>
                </>
              )}
            </div>
          }
        />
        {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
        {q.isLoading && <div className="ix-skel" aria-busy="true" aria-label="Loading dashboard" />}
        {d && <Screen d={d} queue={queue} newLeads={me.data?.newLeads ?? []} onTask={setTaskId} editing={editing} />}
        <TaskFormModal open={newTaskOpen} onClose={() => setNewTaskOpen(false)} />
        <TaskDrawer taskId={taskId} onClose={() => setTaskId(null)} />
      </div>
    </TipLayer>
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

const ageOf = (iso: string, today?: string) => {
  const days = Math.max(0, Math.round((Date.parse((today ?? new Date().toISOString().slice(0, 10)) + 'T00:00:00Z') - Date.parse(iso.slice(0, 10) + 'T00:00:00Z')) / 86_400_000));
  return days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`;
};

/** The one finding, stated in words under the title. */
function finding(d: Insights) {
  const parts: string[] = [];
  if (d.tasks.overdue) parts.push(`${num(d.tasks.overdue)} tasks overdue`);
  if (d.money.pending) parts.push(`${inr(d.money.pending)} awaiting payment`);
  const g = d.gst.months[d.gst.months.length - 1];
  if (g && g.not_filed + g.tax_pending) parts.push(`${g.not_filed + g.tax_pending} ${fmtMonth(g.month)} GST returns open`);
  return parts.length ? parts.join(' · ') : 'Everything is on track today';
}

const ACTION_LABEL: Record<string, string> = {
  overdue: 'Tasks past due date', collect: 'Invoices awaiting payment', gst: 'GST returns open', docs: 'Waiting on client documents',
  leads: 'New leads to assign', invoice: 'Finished work to invoice', kyc: 'Clients with KYC incomplete',
};

/** Thin segmented meter: the parts of one whole, 2px seams, no labels (the KPI note carries the words). */
function Meter({ parts, label }: { parts: { label: string; value: number; color: string }[]; label: string }) {
  const t = useTip();
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <div className="ix-meter" {...tipProps(t, { title: label, rows: parts.map((p) => ({ label: p.label, value: `${num(p.value)} · ${pct(p.value, total)}%`, color: p.color })) })}>
      {total > 0 && parts.filter((p) => p.value > 0).map((p) => <span key={p.label} style={{ flexGrow: p.value, background: p.color }} />)}
    </div>
  );
}

function Kpi({ to, label, value, note, children }: { to: string; label: string; value: string; note: React.ReactNode; children: React.ReactNode }) {
  return (
    <Link to={to} className="ix-kpi">
      <span className="ix-kpi-label">{label}</span>
      <span className="ix-kpi-value tnum">{value}</span>
      {children}
      <span className="ix-kpi-note">{note}</span>
    </Link>
  );
}

// ---------- widgets ----------
type Size = 4 | 6 | 8 | 12;
interface Slot { id: string; size: Size; hidden: boolean }
interface Ctx {
  d: Insights;
  queue: { team: boolean; rows: (Personal['mine'][number] & { assignee_name?: string | null })[]; total: number; loading: boolean; today?: string };
  newLeads: Personal['newLeads'];
  onTask: (id: number) => void;
}
interface WidgetDef { title: string; sizes: Size[]; render: (c: Ctx) => React.ReactNode }

const SIZE_LABEL: Record<Size, string> = { 4: 'S', 6: 'M', 8: 'L', 12: 'Full' };

/** The default arrangement; a saved layout overrides it, and new widgets are appended for users with an older layout. */
const DEFAULT_LAYOUT: Slot[] = [
  { id: 'kpis', size: 12, hidden: false },
  { id: 'actions', size: 4, hidden: false },
  { id: 'gst', size: 4, hidden: false },
  { id: 'fees', size: 4, hidden: false },
  { id: 'queue', size: 8, hidden: false },
  { id: 'leads', size: 4, hidden: false },
  { id: 'status', size: 4, hidden: false },
  { id: 'team', size: 4, hidden: false },
  { id: 'compliance', size: 4, hidden: false },
  { id: 'clients', size: 4, hidden: false },
  { id: 'backlog', size: 4, hidden: false },
];

function mergeLayout(saved: Slot[] | null | undefined): Slot[] {
  if (!saved?.length) return DEFAULT_LAYOUT;
  const known = saved.filter((s) => WIDGETS[s.id] && WIDGETS[s.id].sizes.includes(s.size as Size));
  const missing = DEFAULT_LAYOUT.filter((d) => !known.some((k) => k.id === d.id));
  return [...known, ...missing];
}

const WIDGETS: Record<string, WidgetDef> = {
  kpis: {
    title: 'Key figures', sizes: [12],
    render: ({ d }) => {
      const gm = d.gst.months; const g = gm[gm.length - 1];
      const gTotal = g ? g.filed + g.tax_pending + g.not_filed : 0;
      const comp = d.compliance; const money = d.money;
      const fees = money.not_invoiced + money.pending + money.paid;
      const kycDone = d.clients.active - d.clients.kyc_pending;
      return (
        <section className="ix-kpis" aria-label="Key figures">
          <Kpi to="/clients" label="Active clients" value={num(d.clients.active)} note={<>KYC complete for {pct(kycDone, d.clients.active)}% · {d.clients.gst} on GST</>}>
            <Meter label="KYC status" parts={[{ label: 'KYC complete', value: kycDone, color: V.ink }, { label: 'KYC pending', value: d.clients.kyc_pending, color: V.none }]} />
          </Kpi>
          <Kpi to="/tasks?open=1" label="Open tasks" value={num(d.tasks.open)}
            note={<>{d.tasks.overdue ? <span className="ix-risk-ink">{d.tasks.overdue} overdue</span> : 'None overdue'} · {d.tasks.due_week} due this week</>}>
            <Meter label="Open tasks" parts={[{ label: 'Overdue', value: d.tasks.overdue, color: V.risk }, { label: 'On track', value: d.tasks.open - d.tasks.overdue, color: V.ink }]} />
          </Kpi>
          <Kpi to="/tasks?payment_status=Invoice+shared+%E2%80%93+payment+pending" label="Awaiting payment" value={inr(money.pending)}
            note={<>{money.pending_n} invoices · {pct(money.paid, fees)}% of fees collected</>}>
            <Meter label="Fees on finished work" parts={[{ label: 'Paid', value: money.paid, color: V.ink }, { label: 'Awaiting payment', value: money.pending, color: V.t2 }, { label: 'Not invoiced', value: money.not_invoiced, color: V.none }]} />
          </Kpi>
          <Kpi to="/gst" label={g ? `GST filed, ${fmtMonth(g.month)}` : 'GST filed'} value={g ? `${pct(g.filed, gTotal)}%` : '—'}
            note={g ? <>{g.filed} of {gTotal} returns · <span className="ix-risk-ink">{g.not_filed} not filed</span></> : 'Nothing due yet'}>
            <Meter label="GST returns" parts={g ? [{ label: 'Filed', value: g.filed, color: V.ink }, { label: 'Tax pending', value: g.tax_pending, color: V.t2 }, { label: 'Not filed', value: g.not_filed, color: V.risk }] : []} />
          </Kpi>
          <Kpi to="/compliance" label="Annual compliance" value={`${pct(comp.completed, comp.total)}%`} note={<>{comp.completed} of {comp.total} clients · FY {comp.fy}</>}>
            <Meter label="Annual compliance" parts={[{ label: 'Completed', value: comp.completed, color: V.ink }, { label: 'Ready to file', value: comp.ready, color: V.t1 }, { label: 'ITR only', value: comp.itr_only, color: V.t2 }, { label: 'Pending', value: comp.pending, color: V.none }]} />
          </Kpi>
        </section>
      );
    },
  },
  actions: {
    title: 'Needs action', sizes: [4, 6, 8, 12],
    render: ({ d }) => (
      <Card title="Needs action" desc="Across the firm, most urgent first">
        {d.attention.length ? (
          <ul className="ix-actions">
            {d.attention.map((a) => (
              <li key={a.key}>
                <Link to={a.to} className="ix-action" title={a.amount ? inr(a.amount) : undefined}>
                  <span className={`ix-action-mark ${a.tone}`} aria-hidden="true" />
                  <span className="ix-action-label">{ACTION_LABEL[a.key] ?? a.label}{a.key === 'gst' && a.month ? `, ${fmtMonth(a.month)}` : ''}</span>
                  <span className={`ix-action-count tnum${a.tone === 'bad' ? ' ix-risk-ink' : ''}`}>{num(a.count)}</span>
                  <ChevronRight size={14} strokeWidth={1.5} className="ix-action-go" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="ix-empty">Nothing needs action today.</p>}
      </Card>
    ),
  },
  gst: {
    title: 'GST returns by month', sizes: [4, 6, 8, 12],
    render: ({ d }) => (
      <Card title="GST returns by month" desc={`FY ${d.gst.fy} · hover a month for counts`} to="/gst" link="Grid">
        <Dots items={[{ label: 'Filed', color: V.ink }, { label: 'Tax pending', color: V.t2 }, { label: 'Not filed', color: V.risk }]} />
        {d.gst.months.length ? <GstColumns months={d.gst.months} /> : <p className="ix-empty">No GST returns are due yet this year.</p>}
      </Card>
    ),
  },
  fees: {
    title: 'Fees on finished work', sizes: [4, 6, 8, 12],
    render: ({ d }) => {
      const money = d.money; const fees = money.not_invoiced + money.pending + money.paid;
      const rec = money.receivables && money.receivables.total > 0 ? money.receivables : null;
      return (
        <Card title="Fees on finished work" desc="From invoice to cash" to={d.billing ? '/billing' : undefined} link="Billing">
          <Ring size={108} title="Fees on finished work" center={inrShort(fees)} centerSub="total" fmt={inrShort} parts={[
            { label: 'Paid', value: money.paid, color: V.ink },
            { label: 'Awaiting', value: money.pending, color: V.t2 },
            { label: 'Not invoiced', value: money.not_invoiced, color: V.none },
          ]} />
          {rec ? (
            <div className="ix-sub">
              <h3>Invoices outstanding by age <span className="tnum ix-faint">{inrShort(rec.total)}</span></h3>
              <BarList fmt={inrShort} rows={rec.buckets.map((b) => ({ key: b.label, label: b.label, value: b.value, tip: `Outstanding ${b.label}` }))} />
            </div>
          ) : null}
        </Card>
      );
    },
  },
  queue: {
    title: 'My open tasks', sizes: [6, 8, 12],
    render: ({ queue, onTask }) => (
      <Card title={queue.team ? 'Overdue across the team' : 'My open tasks'} desc={queue.team ? 'Oldest due date first' : `${queue.total} assigned to you, earliest due first`}
        to={queue.team ? '/tasks?overdue=1' : '/my-tasks'}>
        {queue.loading ? <div className="ix-skel" style={{ height: 200 }} /> : !queue.rows.length ? (
          <p className="ix-empty">{queue.team ? 'Nothing is overdue across the team.' : 'No open tasks assigned to you.'}</p>
        ) : (
          <table className="ix-table">
            <thead>
              <tr><th>Task</th><th>Client</th><th>{queue.team ? 'Assignee' : 'Ref'}</th><th className="num">Due</th><th>Status</th></tr>
            </thead>
            <tbody>
              {queue.rows.slice(0, 6).map((t) => {
                const over = isOverdue(t.due_date, t.status, queue.today);
                return (
                  <tr key={t.id} tabIndex={0} onClick={() => onTask(t.id)} onKeyDown={(e) => { if (e.key === 'Enter') onTask(t.id); }}>
                    <td><span className="ix-cell-main" title={t.nature_of_work}>{t.nature_of_work}</span></td>
                    <td><span className="ix-cell-main" title={`${t.client_name} · ${t.lead_code}`}>{t.client_name}</span></td>
                    <td><span className="ix-cell-main ix-muted">{queue.team && t.assignee_name ? t.assignee_name : t.reference_no}</span></td>
                    <td className={`num${over ? ' ix-risk-ink' : ''}`}>{fmtDate(t.due_date)}</td>
                    <td title={t.status}><StatusPill value={t.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    ),
  },
  leads: {
    title: 'Lead pipeline', sizes: [4, 6, 8, 12],
    render: ({ d, newLeads, queue }) => {
      const worked = d.leads.assigned + d.leads.converted;
      return (
        <Card title="Lead pipeline" desc={`${pct(d.leads.converted, d.leads.total)}% of leads became clients`} to="/leads" link="Leads">
          <BarList max={d.leads.total} rows={[
            { key: 'captured', label: 'Captured', value: d.leads.total, tip: 'Leads captured' },
            { key: 'worked', label: 'Worked on', value: worked, sub: `${pct(worked, d.leads.total)}%`, tip: 'Assigned or converted' },
            { key: 'converted', label: 'Converted', value: d.leads.converted, sub: `${pct(d.leads.converted, d.leads.total)}%`, tip: 'Converted to clients' },
          ]} />
          {d.leads.sources.length > 0 && (
            <div className="ix-sub">
              <h3>Where leads come from</h3>
              <Meter label="Lead sources" parts={d.leads.sources.slice(0, 3).map((x, i) => ({ label: x.label, value: x.value, color: [V.ink, V.t1, V.t2][i] }))} />
              <ul className="ix-dots ix-dots-vals">
                {d.leads.sources.slice(0, 3).map((x, i) => (
                  <li key={x.label}><span className="ix-dot" style={{ background: [V.ink, V.t1, V.t2][i] }} />{x.label}<b className="tnum">{x.value}</b></li>
                ))}
              </ul>
            </div>
          )}
          {newLeads.length > 0 && (
            <div className="ix-sub">
              <h3>Waiting to be assigned <Link className="ix-link ix-link-sm" to="/leads?status=New">{d.leads.new} new</Link></h3>
              <ul className="ix-actions">
                {newLeads.slice(0, 3).map((l) => (
                  <li key={l.id}>
                    <Link to={`/leads?open=${l.id}`} className="ix-lead">
                      <span className="ix-lead-main">
                        <span className="ix-cell-main">{l.name}</span>
                        <span className="ix-cell-sub">{l.service_required || l.lead_code}</span>
                      </span>
                      <span className="ix-lead-meta"><span>{l.source}</span><span className="ix-faint">{ageOf(l.created_at, queue.today)}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      );
    },
  },
  status: {
    title: 'Open work by status', sizes: [4, 6, 8, 12],
    render: ({ d }) => (
      <Card title="Open work by status" desc={`${d.tasks.open} open · overdue part in red`} to="/tasks?open=1">
        {d.tasks.by_status.length ? (
          <BarList to={(k) => `/tasks?status=${encodeURIComponent(k)}`}
            rows={d.tasks.by_status.map((s) => ({ key: s.label, label: s.label, value: s.value, risk: s.overdue, tip: s.label }))} />
        ) : <p className="ix-empty">No open tasks.</p>}
        <p className="ix-note">{num(d.tasks.done30)} completed in the last 30 days{d.tasks.on_time !== null ? ` · ${d.tasks.on_time}% on time` : ''}</p>
      </Card>
    ),
  },
  team: {
    title: 'Team load', sizes: [4, 6, 8, 12],
    render: ({ d }) => (
      <Card title="Team load" desc="Open tasks per person · overdue in red" to="/tasks?open=1">
        {d.tasks.workload.length ? (
          <BarList to={(k) => `/tasks?assignee=${k}&open=1`}
            rows={d.tasks.workload.map((w) => ({ key: String(w.id), label: w.name, value: w.open, risk: w.overdue, tip: w.name }))} />
        ) : <p className="ix-empty">Shown to users who can see all work.</p>}
      </Card>
    ),
  },
  compliance: {
    title: 'Annual compliance', sizes: [4, 6, 8, 12],
    render: ({ d }) => {
      const comp = d.compliance;
      return (
        <Card title="Annual compliance" desc={`FY ${comp.fy} · ${comp.total} clients`} to="/compliance" link="Tracker">
          <Ring size={108} title={`Annual compliance FY ${comp.fy}`} center={`${pct(comp.completed, comp.total)}%`} centerSub="done" parts={[
            { label: 'Completed', value: comp.completed, color: V.ink },
            { label: 'Ready to file', value: comp.ready, color: V.t1 },
            { label: 'ITR only', value: comp.itr_only, color: V.t2 },
            { label: 'Pending', value: comp.pending, color: V.none },
          ]} />
          <p className="ix-note">{comp.fee_unpaid} clients with annual fee unpaid · {d.registrations_open} registrations in progress</p>
        </Card>
      );
    },
  },
  backlog: {
    title: 'Filing backlog', sizes: [4, 6, 8, 12],
    render: ({ d }) => {
      const comp = d.compliance;
      return (
        <Card title="Filing backlog" desc={`Clients still open, FY ${comp.fy}`} to="/compliance" link="Tracker">
          {comp.items.length ? (
            <BarList max={Math.max(1, ...comp.items.map((i) => i.applicable))}
              rows={comp.items.map((i) => ({ key: i.key, label: i.label, value: i.open, tip: `${i.label}: ${i.open} of ${i.applicable} open` }))} />
          ) : <p className="ix-empty">No open filings.</p>}
        </Card>
      );
    },
  },
  clients: {
    title: 'Clients by entity', sizes: [4, 6, 8, 12],
    render: ({ d }) => (
      <Card title="Clients by entity" desc={`${d.clients.active} active · ${d.clients.left} left`} to="/clients" link="Clients">
        <BarList to={() => '/clients'} rows={d.clients.mix.slice(0, 6).map((m) => ({ key: m.label, label: m.label, value: m.value, tip: m.label }))} />
      </Card>
    ),
  },
};

// ---------- the board: packed grid, saved per user, drag to reorder ----------
const ROW_UNIT = 4; // px; each widget spans as many 4px rows as its content needs, so nothing stretches and no gap is left
const GAP = 12;

function useLayout() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['dashboard-layout'], queryFn: () => api<{ layout: Slot[] | null }>('/auth/dashboard-layout'), staleTime: Infinity });
  const save = useMutation({
    mutationFn: (layout: Slot[] | null) => api('/auth/dashboard-layout', { method: 'PUT', body: { layout } }),
    onError: () => toast.error('Could not save your layout'),
  });
  const layout = mergeLayout(q.data?.layout);
  /** Apply a change to the latest layout in the cache (never a stale render's copy), then save it. */
  const apply = (fn: (cur: Slot[]) => Slot[] | null) => {
    const cur = mergeLayout(qc.getQueryData<{ layout: Slot[] | null }>(['dashboard-layout'])?.layout);
    const next = fn(cur);
    qc.setQueryData(['dashboard-layout'], { layout: next });
    save.mutate(next);
  };
  return { layout, apply, ready: !q.isLoading, custom: !!q.data?.layout };
}

function Screen({ d, queue, newLeads, onTask, editing }: Ctx & { editing: boolean }) {
  const { layout, apply, ready, custom } = useLayout();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const ctx: Ctx = { d, queue, newLeads, onTask };
  if (!ready) return <div className="ix-skel" aria-busy="true" />;

  const visible = layout.filter((s) => !s.hidden);
  const hidden = layout.filter((s) => s.hidden);
  /** Put widget `id` where `targetId` is now (before it when moving up, after it when moving down). */
  const moveTo = (id: string, targetId: string) => apply((cur) => {
    const from = cur.findIndex((s) => s.id === id);
    const to = cur.findIndex((s) => s.id === targetId);
    if (from < 0 || to < 0 || from === to) return cur;
    const next = [...cur];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
  });
  const shift = (id: string, dir: -1 | 1) => {
    // step past hidden widgets so a move is always visible
    const vis = visible.map((s) => s.id);
    const target = vis[vis.indexOf(id) + dir];
    if (target) moveTo(id, target);
  };
  const patch = (id: string, p: Partial<Slot>) => apply((cur) => cur.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const drop = (targetId: string) => {
    if (dragId && dragId !== targetId) moveTo(dragId, targetId);
    setDragId(null); setOverId(null);
  };

  return (
    <>
      {editing && (
        <div className="ix-editbar" role="region" aria-label="Customize dashboard">
          <span><b>Customize your dashboard.</b> Drag a card by its handle, pick a width, or hide what you don't use. Changes save automatically.</span>
          <div className="spacer" />
          {custom && (
            <button type="button" className="btn sm" onClick={() => apply(() => null)}>
              <RotateCcw size={13} strokeWidth={1.5} /><span>Reset to default</span>
            </button>
          )}
        </div>
      )}
      {editing && hidden.length > 0 && (
        <div className="ix-tray" aria-label="Hidden widgets">
          <span className="ix-tray-label">Hidden</span>
          {hidden.map((s) => (
            <button key={s.id} type="button" className="ix-tray-item" onClick={() => patch(s.id, { hidden: false })}>
              <Plus size={13} strokeWidth={1.75} /><span>{WIDGETS[s.id].title}</span>
            </button>
          ))}
        </div>
      )}
      <div className={`ix-board${editing ? ' editing' : ''}`}>
        {visible.map((s, i) => (
          <Tile key={s.id} slot={s} editing={editing} dragging={dragId === s.id} over={overId === s.id && dragId !== s.id}
            first={i === 0} last={i === visible.length - 1}
            onDragStart={() => setDragId(s.id)} onDragEnd={() => { setDragId(null); setOverId(null); }}
            onDragOver={() => dragId && setOverId(s.id)} onDrop={() => drop(s.id)}
            onSize={(size) => patch(s.id, { size })} onHide={() => patch(s.id, { hidden: true })} onShift={(dir) => shift(s.id, dir)}>
            {WIDGETS[s.id].render(ctx)}
          </Tile>
        ))}
      </div>
    </>
  );
}

function Tile({ slot, editing, dragging, over, first, last, children, onDragStart, onDragEnd, onDragOver, onDrop, onSize, onHide, onShift }: {
  slot: Slot; editing: boolean; dragging: boolean; over: boolean; first: boolean; last: boolean; children: React.ReactNode;
  onDragStart: () => void; onDragEnd: () => void; onDragOver: () => void; onDrop: () => void;
  onSize: (s: Size) => void; onHide: () => void; onShift: (dir: -1 | 1) => void;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState(40);
  const def = WIDGETS[slot.id];
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setSpan(Math.ceil((el.getBoundingClientRect().height + GAP) / ROW_UNIT));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      className={`ix-tile${dragging ? ' dragging' : ''}${over ? ' over' : ''}`}
      style={{ gridColumn: `span ${slot.size}`, gridRowEnd: `span ${span}` }}
      draggable={editing}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', slot.id); onDragStart(); }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => { if (!editing) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; onDragOver(); }}
      onDrop={(e) => { e.preventDefault(); onDrop(); }}
    >
      <div ref={inner} className="ix-tile-inner">
        {editing && (
          <div className="ix-tools">
            <span className="ix-grip" aria-hidden="true"><GripVertical size={14} strokeWidth={1.5} /></span>
            <span className="ix-tools-title">{def.title}</span>
            {def.sizes.length > 1 && (
              <div className="ix-sizes" role="group" aria-label={`Width of ${def.title}`}>
                {def.sizes.map((sz) => (
                  <button key={sz} type="button" aria-pressed={slot.size === sz} className={slot.size === sz ? 'on' : ''} onClick={() => onSize(sz)}>{SIZE_LABEL[sz]}</button>
                ))}
              </div>
            )}
            <button type="button" className="ix-tool" onClick={() => onShift(-1)} disabled={first} aria-label={`Move ${def.title} earlier`}><ArrowUp size={14} strokeWidth={1.5} /></button>
            <button type="button" className="ix-tool" onClick={() => onShift(1)} disabled={last} aria-label={`Move ${def.title} later`}><ArrowDown size={14} strokeWidth={1.5} /></button>
            <button type="button" className="ix-tool" onClick={onHide} aria-label={`Hide ${def.title}`}><EyeOff size={14} strokeWidth={1.5} /></button>
          </div>
        )}
        <div className="ix-tile-body" inert={editing ? true : undefined}>{children}</div>
      </div>
    </div>
  );
}
