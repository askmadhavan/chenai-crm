import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { fmtDate, fmtMonth } from '../lib/format';
import { ErrorBox, PageHead, StaffAvatar } from '../components/ui';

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
  compliance: { fy: string; total: number; completed: number; ready: number; itr_only: number; pending: number; fee_unpaid: number; items: { key: string; label: string; open: number; applicable: number }[] };
  registrations_open: number;
  attention: { key: string; tone: 'bad' | 'warn' | 'info' | 'neutral'; count: number; amount?: number; month?: string; label: string; to: string }[];
}

// ---------- helpers ----------
const inr = (v: number) => '₹' + Math.round(v).toLocaleString('en-IN');
/** Indian compact money: ₹57,000 · ₹1.2L · ₹3.4Cr */
function inrShort(v: number) {
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(v >= 1e8 ? 0 : 1).replace(/\.0$/, '')}Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(v >= 1e6 ? 0 : 1).replace(/\.0$/, '')}L`;
  return inr(v);
}
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const num = (v: number) => v.toLocaleString('en-IN');

/** Width of an element, kept current on resize, so SVG charts draw at true pixel size (text never stretches). */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

// ---------- shared hover tooltip ----------
type TipContent = { title: string; rows: { label: string; value: string; color?: string }[] };
const TipCtx = React.createContext<{ show: (e: React.MouseEvent | React.FocusEvent, c: TipContent) => void; hide: () => void }>({
  show: () => {},
  hide: () => {},
});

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
  const left = tip ? Math.min(tip.x + 14, window.innerWidth - 232) : 0;
  return (
    <TipCtx.Provider value={{ show, hide }}>
      {children}
      {tip && (
        <div className="ins-tip" role="tooltip" style={{ left, top: Math.max(8, tip.y - 12) }}>
          <div className="ins-tip-title">{tip.c.title}</div>
          {tip.c.rows.map((r) => (
            <div key={r.label} className="ins-tip-row">
              {r.color && <span className="ins-key" style={{ background: r.color }} />}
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

/** Props that make any element show a tooltip on hover and on keyboard focus. */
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

// chart colours (validated: adjacent CVD ΔE ≥ 9, normal-vision ΔE ≥ 19 on white; amber is always labelled)
const C = {
  good: 'var(--viz-good)',
  warn: 'var(--viz-warn)',
  bad: 'var(--viz-bad)',
  info: 'var(--viz-info)',
  teal: 'var(--viz-teal)',
  quiet: 'var(--viz-quiet)',
  seq: ['var(--viz-seq-1)', 'var(--viz-seq-2)', 'var(--viz-seq-3)'],
  cat: ['var(--viz-cat-1)', 'var(--viz-cat-2)', 'var(--viz-cat-3)', 'var(--viz-cat-4)'],
  other: 'var(--viz-quiet)',
  deep: ['#2370CD', '#1757AC', '#0E3D7E'],
};

// ---------- building blocks ----------
function Legend({ items }: { items: { label: string; color: string; value?: string }[] }) {
  return (
    <ul className="ins-legend">
      {items.map((i) => (
        <li key={i.label}>
          <span className="ins-key" style={{ background: i.color }} />
          <span>{i.label}</span>
          {i.value !== undefined && <b className="tnum">{i.value}</b>}
        </li>
      ))}
    </ul>
  );
}

/** One whole split into parts: thin rounded track with 2px surface gaps between segments. */
function SegBar({ parts, title, height = 12 }: { parts: { label: string; value: number; color: string; display?: string }[]; title: string; height?: number }) {
  const t = useTip();
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <div className="ins-seg empty" style={{ height }} />;
  return (
    <div className="ins-seg" style={{ height }}>
      {parts.filter((p) => p.value > 0).map((p) => (
        <div
          key={p.label}
          className="ins-seg-part"
          style={{ flexGrow: p.value, background: p.color }}
          {...tipProps(t, { title, rows: [{ label: p.label, value: `${p.display ?? num(p.value)} · ${pct(p.value, total)}%`, color: p.color }] })}
        />
      ))}
    </div>
  );
}

function Panel({ title, meta, to, toLabel, children, className = '' }: { title: string; meta?: React.ReactNode; to?: string; toLabel?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ins-panel ${className}`}>
      <div className="panel-head">
        <h2>{title}</h2>
        {meta && <span className="small muted">{meta}</span>}
        <div className="spacer" />
        {to && (
          <Link className="btn ghost sm" to={to}>
            <span>{toLabel ?? 'Open'}</span>
            <ArrowUpRight size={13} strokeWidth={1.5} />
          </Link>
        )}
      </div>
      <div className="panel-body">{children}</div>
    </section>
  );
}

// ---------- KPI tiles ----------
function Kpi({ label, value, sub, to, children, tone }: { label: string; value: string; sub?: React.ReactNode; to: string; children?: React.ReactNode; tone?: 'bad' | 'good' }) {
  return (
    <Link to={to} className={`ins-kpi${tone ? ` ${tone}` : ''}`}>
      <div className="ins-kpi-label">{label}</div>
      <div className="ins-kpi-value tnum">{value}</div>
      <div className="ins-kpi-viz">{children}</div>
      {sub && <div className="ins-kpi-sub">{sub}</div>}
    </Link>
  );
}

/** Tiny line of a percentage across months; current point marked. */
function Spark({ values, labels }: { values: number[]; labels: string[] }) {
  const t = useTip();
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = 28;
  if (values.length < 2) return <div ref={ref} style={{ height: h }} />;
  const x = (i: number) => 4 + (i * (w - 8)) / (values.length - 1);
  const y = (v: number) => h - 4 - (v / 100) * (h - 8);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const last = values.length - 1;
  return (
    <div ref={ref} style={{ height: h }}>
      {w > 0 && (
        <svg width={w} height={h} aria-hidden="true">
          <path d={d} fill="none" stroke="var(--viz-quiet-ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {values.map((v, i) => (
            <rect key={i} x={x(i) - (w / values.length) / 2} y={0} width={w / values.length} height={h} fill="transparent"
              onMouseMove={(e) => t.show(e, { title: fmtMonth(labels[i]), rows: [{ label: 'Filed', value: `${v}%` }] })} onMouseLeave={t.hide} />
          ))}
          <circle cx={x(last)} cy={y(values[last])} r={4} fill="var(--primary)" stroke="var(--surface)" strokeWidth={2} />
        </svg>
      )}
    </div>
  );
}

function Meter({ value, max, color, track }: { value: number; max: number; color: string; track?: string }) {
  return (
    <div className="ins-meter" style={{ background: track }}>
      <div className="ins-meter-fill" style={{ transform: `scaleX(${max ? Math.min(1, value / max) : 0})`, background: color }} />
    </div>
  );
}

// ---------- charts ----------
/** Stacked monthly columns: filed / tax pending / not filed. */
function GstColumns({ months }: { months: Insights['gst']['months'] }) {
  const t = useTip();
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = 220, padL = 32, padB = 24, padT = 18;
  const max = Math.max(1, ...months.map((m) => m.filed + m.tax_pending + m.not_filed));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const plotH = h - padB - padT;
  const band = months.length ? (w - padL) / months.length : 0;
  const bw = Math.min(24, band * 0.56);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return (
    <div ref={ref} className="ins-chart">
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label="GST returns by month: filed, tax payment pending and not filed">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={w} y1={y(v)} y2={y(v)} stroke="var(--rule)" strokeWidth={1} />
              <text x={padL - 8} y={y(v) + 4} textAnchor="end" className="ins-axis">{v}</text>
            </g>
          ))}
          {months.map((m, i) => {
            const cx = padL + band * i + band / 2;
            const total = m.filed + m.tax_pending + m.not_filed;
            const segs = [
              { label: 'Filed', v: m.filed, color: C.good },
              { label: 'Tax payment pending', v: m.tax_pending, color: C.warn },
              { label: 'Not filed', v: m.not_filed, color: C.bad },
            ].filter((s) => s.v > 0);
            let acc = 0;
            const isLast = i === months.length - 1;
            return (
              <g key={m.month} className="ins-col" style={{ animationDelay: `${i * 30}ms` }}
                {...tipProps(t, {
                  title: `${fmtMonth(m.month)} · ${pct(m.filed, total)}% filed`,
                  rows: [
                    { label: 'Filed', value: num(m.filed), color: C.good },
                    { label: 'Tax payment pending', value: num(m.tax_pending), color: C.warn },
                    { label: 'Not filed', value: num(m.not_filed), color: C.bad },
                  ],
                })}>
                <rect x={cx - band / 2} y={padT} width={band} height={plotH} fill="transparent" />
                {segs.map((s, si) => {
                  const y0 = y(acc), y1 = y(acc + s.v);
                  acc += s.v;
                  const topSeg = si === segs.length - 1;
                  const hgt = Math.max(0, y0 - y1 - (topSeg ? 0 : 2));
                  return topSeg
                    ? <path key={s.label} d={roundTop(cx - bw / 2, y1, bw, hgt, Math.min(4, hgt))} fill={s.color} />
                    : <rect key={s.label} x={cx - bw / 2} y={y1 + 2} width={bw} height={hgt} fill={s.color} />;
                })}
                {isLast && <text x={cx} y={y(total) - 6} textAnchor="middle" className="ins-axis strong">{pct(m.filed, total)}%</text>}
                <text x={cx} y={h - 6} textAnchor="middle" className={`ins-axis${isLast ? ' strong' : ''}`}>
                  {band < 40 ? fmtMonth(m.month).slice(0, 1) : fmtMonth(m.month).split(' ')[0]}
                </text>
              </g>
            );
          })}
          <line x1={padL} x2={w} y1={y(0)} y2={y(0)} stroke="var(--border-strong)" strokeWidth={1} />
        </svg>
      )}
    </div>
  );
}
function niceStep(max: number) {
  const raw = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
/** Rect path with only the top corners rounded (data end), square at the baseline. */
function roundTop(x: number, y: number, w: number, h: number, r: number) {
  if (h <= 0) return '';
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** Horizontal bars with a label column; optional overdue share stacked at the start. */
function HBars({ rows, max, to, fmt = num }: { rows: { label: React.ReactNode; key: string; value: number; alert?: number; color?: string; tipTitle: string; href?: string }[]; max?: number; to?: (k: string) => string; fmt?: (v: number) => string }) {
  const t = useTip();
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="ins-hbars">
      {rows.map((r) => {
        const alert = r.alert ?? 0;
        const body = (
          <>
            <div className="ins-hbar-label">{r.label}</div>
            <div className="ins-hbar-track"
              {...tipProps(t, {
                title: r.tipTitle,
                rows: r.alert !== undefined
                  ? [{ label: 'Overdue', value: num(alert), color: C.bad }, { label: 'On track', value: num(r.value - alert), color: r.color ?? C.info }]
                  : [{ label: 'Value', value: fmt(r.value) }],
              })}>
              <div className="ins-hbar" style={{ width: `${(r.value / m) * 100}%` }}>
                {alert > 0 && <span style={{ flexGrow: alert, background: C.bad }} />}
                {r.value - alert > 0 && <span style={{ flexGrow: r.value - alert, background: r.color ?? C.info }} />}
              </div>
            </div>
            <div className="ins-hbar-val tnum">
              {fmt(r.value)}
              {alert > 0 && <span className="ins-bad-ink"> · {alert}</span>}
            </div>
          </>
        );
        return to ? <Link key={r.key} to={to(r.key)} className="ins-hbar-row">{body}</Link> : <div key={r.key} className="ins-hbar-row">{body}</div>;
      })}
    </div>
  );
}

type Part = { label: string; value: number; color: string };

/** Fold everything past the first `keep` categories into "Other" (categorical hues are never cycled). */
function topN(rows: LabelValue[], keep = 3): Part[] {
  const head = rows.slice(0, keep).map((r, i) => ({ label: r.label, value: r.value, color: C.cat[i] }));
  const rest = rows.slice(keep).reduce((a, r) => a + r.value, 0);
  return rest > 0 ? [...head, { label: 'Other', value: rest, color: C.other }] : head;
}

function arc(cx: number, cy: number, R: number, r: number, a0: number, a1: number) {
  const p = (rad: number, a: number) => `${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(R, a0)}A${R},${R} 0 ${large} 1 ${p(R, a1)}L${p(r, a1)}A${r},${r} 0 ${large} 0 ${p(r, a0)}Z`;
}

/** Donut with the headline number in the hole and a value legend beside it. */
function Donut({ parts, center, centerSub, title, fmt = num, size = 156 }: { parts: Part[]; center: string; centerSub: string; title: string; fmt?: (v: number) => string; size?: number }) {
  const t = useTip();
  const live = parts.filter((p) => p.value > 0);
  const total = live.reduce((a, p) => a + p.value, 0);
  const R = size / 2, r = R * 0.66, c = R;
  let a = -Math.PI / 2;
  return (
    <div className="ins-donut">
      <div className="ins-donut-fig" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${title}: ${live.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}`}>
          {!total && <circle cx={c} cy={c} r={(R + r) / 2} fill="none" stroke="var(--surface-2)" strokeWidth={R - r} />}
          {live.map((p, i) => {
            const sweep = (p.value / total) * Math.PI * 2;
            const a0 = a, a1 = a + Math.min(sweep, Math.PI * 2 - 0.0001);
            a += sweep;
            return (
              <path key={p.label} d={arc(c, c, R - 2, r, a0, a1)} fill={p.color} stroke="var(--surface)" strokeWidth={live.length > 1 ? 2 : 0}
                className="ins-slice" style={{ animationDelay: `${i * 60}ms` }}
                {...tipProps(t, { title, rows: [{ label: p.label, value: `${fmt(p.value)} · ${pct(p.value, total)}%`, color: p.color }] })} />
            );
          })}
        </svg>
        <div className="ins-donut-center">
          <b className="tnum">{center}</b>
          <span>{centerSub}</span>
        </div>
      </div>
      <ul className="ins-donut-legend">
        {parts.map((p) => (
          <li key={p.label}>
            <span className="ins-key" style={{ background: p.color }} />
            <span className="ins-ellipsis" title={p.label}>{p.label}</span>
            <b className="tnum">{fmt(p.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Centered funnel: each stage's width is its share of the first stage. */
function Funnel({ stages }: { stages: { label: string; value: number }[] }) {
  const t = useTip();
  const top = Math.max(1, stages[0]?.value ?? 1);
  return (
    <div className="ins-funnel">
      {stages.map((s, i) => (
        <div key={s.label} className="ins-funnel-row">
          <div className="ins-funnel-bar" style={{ width: `${Math.max(28, (s.value / top) * 100)}%`, background: C.deep[Math.min(i, 2)] }}
            {...tipProps(t, { title: s.label, rows: [{ label: 'Leads', value: `${num(s.value)} · ${pct(s.value, top)}%` }] })}>
            <span>{s.label}</span>
            <b className="tnum">{num(s.value)}</b>
          </div>
          {i > 0 && <div className="ins-funnel-rate tnum">{pct(s.value, stages[i - 1].value)}%</div>}
        </div>
      ))}
    </div>
  );
}

/** Simple value columns with the value on each cap (e.g. receivables by age). */
function ValueColumns({ items, fmt = num, title }: { items: { label: string; value: number; color: string }[]; fmt?: (v: number) => string; title: string }) {
  const t = useTip();
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = 180, padB = 22, padT = 20;
  const max = Math.max(1, ...items.map((i) => i.value));
  const band = items.length ? w / items.length : 0;
  const bw = Math.min(40, band * 0.5);
  const plotH = h - padB - padT;
  return (
    <div ref={ref} className="ins-chart" style={{ minHeight: h }}>
      {w > 0 && (
        <svg width={w} height={h} role="img" aria-label={title}>
          {items.map((it, i) => {
            const cx = band * i + band / 2;
            const bh = (it.value / max) * plotH;
            return (
              <g key={it.label} className="ins-col" {...tipProps(t, { title, rows: [{ label: it.label, value: fmt(it.value), color: it.color }] })}>
                <rect x={cx - band / 2} y={padT} width={band} height={plotH} fill="transparent" />
                <path d={roundTop(cx - bw / 2, padT + plotH - bh, bw, bh, Math.min(4, bh))} fill={it.color} />
                <text x={cx} y={padT + plotH - bh - 6} textAnchor="middle" className="ins-axis strong">{fmt(it.value)}</text>
                <text x={cx} y={h - 6} textAnchor="middle" className="ins-axis">{it.label}</text>
              </g>
            );
          })}
          <line x1={0} x2={w} y1={padT + plotH} y2={padT + plotH} stroke="var(--border-strong)" strokeWidth={1} />
        </svg>
      )}
    </div>
  );
}

// ---------- page ----------
export function InsightsPage() {
  const q = useQuery({ queryKey: ['insights'], queryFn: () => api<Insights>('/insights'), staleTime: 60_000 });
  const d = q.data;

  return (
    <TipLayer>
      <div className="page stack ins">
        <PageHead
          title="Insights"
          sub={d ? `The whole firm on one screen · as of ${fmtDate(d.today)}` : 'The whole firm on one screen'}
          actions={
            <button type="button" className="btn" onClick={() => q.refetch()} disabled={q.isFetching}>
              <RefreshCw size={14} strokeWidth={1.5} className={q.isFetching ? 'spin' : undefined} />
              <span>Refresh</span>
            </button>
          }
        />
        {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
        {q.isLoading && <Skeleton />}
        {d && <Dashboard d={d} />}
      </div>
    </TipLayer>
  );
}

function Skeleton() {
  return (
    <div className="ins-grid" aria-busy="true" aria-label="Loading insights">
      {Array.from({ length: 5 }).map((_, i) => <div key={i} className="ins-kpi ins-skel" />)}
      <div className="panel ins-skel ins-span-12" style={{ height: 260 }} />
    </div>
  );
}

const ATTN_LABEL: Record<string, string> = {
  overdue: 'Overdue tasks', collect: 'Unpaid invoices', gst: 'GST returns open', docs: 'Docs awaited',
  leads: 'New leads', invoice: 'To invoice', kyc: 'KYC pending',
};

function Dashboard({ d }: { d: Insights }) {
  const gm = d.gst.months;
  const lastGst = gm[gm.length - 1];
  const lastTotal = lastGst ? lastGst.filed + lastGst.tax_pending + lastGst.not_filed : 0;
  const comp = d.compliance;
  const money = d.money;
  const moneyTotal = money.not_invoiced + money.pending + money.paid;
  const kycDone = d.clients.active - d.clients.kyc_pending;
  const rec = money.receivables && money.receivables.total > 0 ? money.receivables : null;

  return (
    <>
      {/* ---- headline cards ---- */}
      <div className="ins-kpis">
        <Kpi label="Active clients" value={num(d.clients.active)} to="/clients">
          <Meter value={kycDone} max={d.clients.active} color={C.good} />
          <div className="ins-kpi-cap">KYC {pct(kycDone, d.clients.active)}% done</div>
        </Kpi>
        <Kpi label="Open tasks" value={num(d.tasks.open)} to="/tasks?open=1" tone={d.tasks.overdue ? 'bad' : undefined}>
          <Meter value={d.tasks.overdue} max={d.tasks.open} color={C.bad} />
          <div className="ins-kpi-cap"><span className="ins-bad-ink">{d.tasks.overdue}</span> overdue</div>
        </Kpi>
        <Kpi label="Unpaid invoices" value={inrShort(money.pending)} to="/tasks?payment_status=Invoice+shared+%E2%80%93+payment+pending">
          <SegBar height={8} title="Fees on finished work" parts={[
            { label: 'Paid', value: money.paid, color: C.good, display: inr(money.paid) },
            { label: 'Unpaid', value: money.pending, color: C.warn, display: inr(money.pending) },
            { label: 'Not invoiced', value: money.not_invoiced, color: C.quiet, display: inr(money.not_invoiced) },
          ]} />
          <div className="ins-kpi-cap">{pct(money.paid, moneyTotal)}% collected</div>
        </Kpi>
        <Kpi label={lastGst ? `GST filed · ${fmtMonth(lastGst.month)}` : 'GST filed'} value={lastGst ? `${pct(lastGst.filed, lastTotal)}%` : '—'} to="/gst"
          tone={lastGst && pct(lastGst.filed, lastTotal) >= 90 ? 'good' : undefined}>
          <Spark values={gm.map((m) => pct(m.filed, m.filed + m.tax_pending + m.not_filed))} labels={gm.map((m) => m.month)} />
          <div className="ins-kpi-cap">{lastGst ? `${lastGst.filed} of ${lastTotal}` : 'Not due yet'}</div>
        </Kpi>
        <Kpi label="Annual compliance" value={`${pct(comp.completed, comp.total)}%`} to="/compliance">
          <Meter value={comp.completed} max={comp.total} color={C.good} />
          <div className="ins-kpi-cap">FY {comp.fy}</div>
        </Kpi>
      </div>

      {/* ---- action strip ---- */}
      {d.attention.length > 0 && (
        <div className="ins-chips" role="list" aria-label="Needs attention">
          {d.attention.map((a) => (
            <Link key={a.key} to={a.to} role="listitem" className={`ins-chip ${a.tone}`} title={`${a.count} ${a.label}${a.month ? ' ' + fmtMonth(a.month) : ''}`}>
              <b className="tnum">{num(a.count)}</b>
              <span>{ATTN_LABEL[a.key] ?? a.label}</span>
            </Link>
          ))}
        </div>
      )}

      <div className="ins-grid">
        <Panel title="Open work by status" to="/tasks?open=1" className="ins-span-4">
          <Donut title="Open tasks" center={num(d.tasks.open)} centerSub="open"
            parts={d.tasks.by_status.slice(0, 3).map((s, i) => ({ label: s.label, value: s.value, color: C.cat[i] }))
              .concat(d.tasks.by_status.length > 3 ? [{ label: 'Other', value: d.tasks.by_status.slice(3).reduce((a, s) => a + s.value, 0), color: C.other }] : [])} />
        </Panel>

        <Panel title="Team load" to="/tasks?open=1" className="ins-span-4">
          {d.tasks.workload.length ? (
            <>
              <HBars to={(k) => `/tasks?assignee=${k}&open=1`}
                rows={d.tasks.workload.map((w) => ({
                  key: String(w.id),
                  label: <span className="row" style={{ gap: 8, minWidth: 0 }}><StaffAvatar name={w.name} size={20} /><span className="ins-ellipsis">{w.name.split(' ')[0]}</span></span>,
                  value: w.open, alert: w.overdue, tipTitle: w.name,
                }))} />
              <Legend items={[{ label: 'Overdue', color: C.bad }, { label: 'On track', color: C.info }]} />
            </>
          ) : <div className="ins-empty">Visible to managers</div>}
        </Panel>

        <Panel title="Fees: work to cash" to={d.billing ? '/billing' : '/tasks'} className="ins-span-4">
          <Donut title="Fees on finished work" center={inrShort(moneyTotal)} centerSub="fees" fmt={inrShort} parts={[
            { label: 'Paid', value: money.paid, color: C.good },
            { label: 'Unpaid', value: money.pending, color: C.warn },
            { label: 'Not invoiced', value: money.not_invoiced, color: C.quiet },
          ]} />
        </Panel>

        <Panel title="GST filing by month" meta={`FY ${d.gst.fy}`} to="/gst" className="ins-span-8">
          {gm.length ? (
            <>
              <GstColumns months={gm} />
              <Legend items={[{ label: 'Filed', color: C.good }, { label: 'Tax pending', color: C.warn }, { label: 'Not filed', color: C.bad }]} />
            </>
          ) : <div className="ins-empty">Nothing due yet</div>}
        </Panel>

        <Panel title="Annual compliance" meta={`FY ${comp.fy}`} to="/compliance" className="ins-span-4">
          <Donut title={`Annual compliance FY ${comp.fy}`} center={`${pct(comp.completed, comp.total)}%`} centerSub="complete" parts={[
            { label: 'Completed', value: comp.completed, color: C.good },
            { label: 'Ready to file', value: comp.ready, color: C.info },
            { label: 'ITR only', value: comp.itr_only, color: C.teal },
            { label: 'Pending', value: comp.pending, color: C.warn },
          ]} />
        </Panel>

        <Panel title="Lead funnel" to="/leads" className="ins-span-4">
          <Funnel stages={[
            { label: 'Captured', value: d.leads.total },
            { label: 'Worked on', value: d.leads.assigned + d.leads.converted },
            { label: 'Converted', value: d.leads.converted },
          ]} />
        </Panel>

        <Panel title="Lead sources" to="/leads" className="ins-span-4">
          <Donut title="Lead sources" center={num(d.leads.total)} centerSub="leads" parts={topN(d.leads.sources)} />
        </Panel>

        <Panel title="Client mix" to="/clients" className="ins-span-4">
          <Donut title="Active clients by entity" center={num(d.clients.active)} centerSub="clients" parts={topN(d.clients.mix)} />
        </Panel>

        {comp.items.length > 0 && (
          <Panel title="Filing backlog" meta="clients pending" to="/compliance" className={rec ? 'ins-span-6' : 'ins-span-12'}>
            <HBars max={Math.max(...comp.items.map((i) => i.applicable))}
              rows={comp.items.map((i) => ({ key: i.key, label: i.label, value: i.open, color: C.warn, tipTitle: `${i.label}: ${i.open} of ${i.applicable} open` }))} />
          </Panel>
        )}

        {rec && (
          <Panel title="Receivables by age" meta={inrShort(rec.total)} to="/billing" className={comp.items.length ? 'ins-span-6' : 'ins-span-12'}>
            <ValueColumns title="GST invoices outstanding by age" fmt={inrShort}
              items={rec.buckets.map((b, i) => ({ label: b.label.replace(' days', 'd'), value: b.value, color: ['#84B9F3', '#338CED', '#1B64BE', '#0E3D7E'][i] }))} />
          </Panel>
        )}
      </div>
    </>
  );
}
