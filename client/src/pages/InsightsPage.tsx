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
function Kpi({ label, value, sub, to, children, tone }: { label: string; value: string; sub: React.ReactNode; to: string; children?: React.ReactNode; tone?: 'bad' | 'good' }) {
  return (
    <Link to={to} className={`ins-kpi${tone ? ` ${tone}` : ''}`}>
      <div className="ins-kpi-label">{label}</div>
      <div className="ins-kpi-value tnum">{value}</div>
      <div className="ins-kpi-viz">{children}</div>
      <div className="ins-kpi-sub">{sub}</div>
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
  const h = 260, padL = 32, padB = 24, padT = 18;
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
function HBars({ rows, max, to }: { rows: { label: React.ReactNode; key: string; value: number; alert?: number; color?: string; tipTitle: string; href?: string }[]; max?: number; to?: (k: string) => string }) {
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
                  : [{ label: 'Count', value: num(r.value) }],
              })}>
              <div className="ins-hbar" style={{ width: `${(r.value / m) * 100}%` }}>
                {alert > 0 && <span style={{ flexGrow: alert, background: C.bad }} />}
                {r.value - alert > 0 && <span style={{ flexGrow: r.value - alert, background: r.color ?? C.info }} />}
              </div>
            </div>
            <div className="ins-hbar-val tnum">
              {num(r.value)}
              {alert > 0 && <span className="ins-bad-ink"> · {alert}</span>}
            </div>
          </>
        );
        return to ? <Link key={r.key} to={to(r.key)} className="ins-hbar-row">{body}</Link> : <div key={r.key} className="ins-hbar-row">{body}</div>;
      })}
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

function Dashboard({ d }: { d: Insights }) {
  const gm = d.gst.months;
  const lastGst = gm[gm.length - 1];
  const lastTotal = lastGst ? lastGst.filed + lastGst.tax_pending + lastGst.not_filed : 0;
  const gstPctSeries = gm.map((m) => pct(m.filed, m.filed + m.tax_pending + m.not_filed));
  const comp = d.compliance;
  const money = d.money;
  const moneyTotal = money.not_invoiced + money.pending + money.paid;
  const kycDone = d.clients.active - d.clients.kyc_pending;
  const workedLeads = d.leads.assigned + d.leads.converted;

  return (
    <>
      {/* ---- 1. headline numbers ---- */}
      <div className="ins-kpis">
        <Kpi label="Active clients" value={num(d.clients.active)} to="/clients"
          sub={<><b>{d.clients.gst}</b> on GST · <b>{d.clients.kyc_pending}</b> KYC pending</>}>
          <Meter value={kycDone} max={d.clients.active} color={C.good} />
          <div className="ins-kpi-cap">KYC complete {pct(kycDone, d.clients.active)}%</div>
        </Kpi>
        <Kpi label="Open tasks" value={num(d.tasks.open)} to="/tasks?open=1" tone={d.tasks.overdue ? 'bad' : undefined}
          sub={<><b className="ins-bad-ink">{d.tasks.overdue} overdue</b> · {d.tasks.due_week} due in 7 days</>}>
          <Meter value={d.tasks.overdue} max={d.tasks.open} color={C.bad} />
          <div className="ins-kpi-cap">{pct(d.tasks.overdue, d.tasks.open)}% past due date</div>
        </Kpi>
        <Kpi label="Waiting for payment" value={inrShort(money.pending)} to="/tasks?payment_status=Invoice+shared+%E2%80%93+payment+pending"
          sub={<><b>{money.pending_n}</b> invoices · {inrShort(money.not_invoiced)} to invoice</>}>
          <SegBar height={8} title="Completed work" parts={[
            { label: 'Paid', value: money.paid, color: C.good, display: inr(money.paid) },
            { label: 'Payment pending', value: money.pending, color: C.warn, display: inr(money.pending) },
            { label: 'Not invoiced', value: money.not_invoiced, color: C.quiet, display: inr(money.not_invoiced) },
          ]} />
          <div className="ins-kpi-cap">{pct(money.paid, moneyTotal)}% of finished work collected</div>
        </Kpi>
        <Kpi label={lastGst ? `GST filed · ${fmtMonth(lastGst.month)}` : 'GST filed'} value={lastGst ? `${pct(lastGst.filed, lastTotal)}%` : '—'} to="/gst"
          tone={lastGst && pct(lastGst.filed, lastTotal) >= 90 ? 'good' : undefined}
          sub={lastGst ? <><b>{lastGst.filed}</b> of {lastTotal} returns · {lastGst.not_filed + lastGst.tax_pending} open</> : 'No GST clients yet'}>
          <Spark values={gstPctSeries} labels={gm.map((m) => m.month)} />
        </Kpi>
        <Kpi label="Annual compliance" value={`${pct(comp.completed, comp.total)}%`} to="/compliance"
          sub={<><b>{comp.completed}</b> of {comp.total} clients completed</>}>
          <Meter value={comp.completed} max={comp.total} color={C.good} />
          <div className="ins-kpi-cap">FY {comp.fy} · {comp.ready + comp.itr_only} close to done</div>
        </Kpi>
      </div>

      <div className="ins-grid">
        {/* ---- 2. what to do now ---- */}
        <Panel title="Needs attention" meta={d.attention.length ? `${d.attention.length} items` : undefined} className="ins-span-4 ins-attn-panel">
          {!d.attention.length ? (
            <div className="ins-empty">Nothing is waiting. Every task is on time and every invoice is paid.</div>
          ) : (
            <ol className="ins-attn">
              {d.attention.map((a) => (
                <li key={a.key}>
                  <Link to={a.to} className={`ins-attn-item ${a.tone}`}>
                    <span className="ins-attn-count tnum">{num(a.count)}</span>
                    <span className="ins-attn-text">
                      {a.label}{a.month ? ` ${fmtMonth(a.month)}` : ''}
                      {a.amount ? <span className="ins-attn-amt tnum"> · {inr(a.amount)}</span> : null}
                    </span>
                    <ArrowUpRight size={14} strokeWidth={1.5} className="ins-attn-go" />
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="Where open work is stuck" meta={`${d.tasks.open} open`} to="/tasks?open=1" toLabel="Tasks" className="ins-span-4">
          {d.tasks.by_status.length ? (
            <>
              <HBars
                to={(k) => `/tasks?status=${encodeURIComponent(k)}`}
                rows={d.tasks.by_status.map((s) => ({ key: s.label, label: s.label, value: s.value, alert: s.overdue, tipTitle: s.label }))}
              />
              <Legend items={[{ label: 'Overdue', color: C.bad }, { label: 'On track', color: C.info }]} />
            </>
          ) : <div className="ins-empty">No open tasks.</div>}
          <div className="ins-foot">
            <span><b className="tnum">{num(d.tasks.done30)}</b> completed in the last 30 days</span>
            {d.tasks.on_time !== null && <span><b className="tnum">{d.tasks.on_time}%</b> finished on time</span>}
          </div>
        </Panel>

        <Panel title="Team load" meta="Open · overdue" to="/tasks?open=1" toLabel="Tasks" className="ins-span-4">
          {d.tasks.workload.length ? (
            <>
              <HBars
                to={(k) => `/tasks?assignee=${k}&open=1`}
                rows={d.tasks.workload.map((w) => ({
                  key: String(w.id),
                  label: <span className="row" style={{ gap: 8, minWidth: 0 }}><StaffAvatar name={w.name} size={20} /><span className="ins-ellipsis">{w.name}</span></span>,
                  value: w.open, alert: w.overdue, tipTitle: w.name,
                }))}
              />
              <Legend items={[{ label: 'Overdue', color: C.bad }, { label: 'On track', color: C.info }]} />
            </>
          ) : <div className="ins-empty">Team load is shown to users who can see all work.</div>}
        </Panel>

        {/* ---- 3. compliance ---- */}
        <Panel title="GST filing by month" meta={`FY ${d.gst.fy}`} to="/gst" toLabel="GST grid" className="ins-span-7">
          {gm.length ? (
            <>
              <GstColumns months={gm} />
              <Legend items={[
                { label: 'Filed', color: C.good, value: lastGst ? num(lastGst.filed) : undefined },
                { label: 'Tax payment pending', color: C.warn, value: lastGst ? num(lastGst.tax_pending) : undefined },
                { label: 'Not filed', color: C.bad, value: lastGst ? num(lastGst.not_filed) : undefined },
              ]} />
              {lastGst && <div className="ins-note">Counts beside the legend are for {fmtMonth(lastGst.month)}. Hover a column for any month.</div>}
            </>
          ) : <div className="ins-empty">No GST returns are due yet this year.</div>}
        </Panel>

        <Panel title="Annual compliance" meta={`FY ${comp.fy} · ${comp.total} clients`} to="/compliance" toLabel="Tracker" className="ins-span-5">
          <div className="ins-big">
            <span className="tnum">{pct(comp.completed, comp.total)}%</span>
            <span className="muted">of clients fully completed</span>
          </div>
          <SegBar height={16} title={`Annual compliance FY ${comp.fy}`} parts={[
            { label: 'Completed', value: comp.completed, color: C.good },
            { label: 'Ready to file', value: comp.ready, color: C.info },
            { label: 'ITR only pending', value: comp.itr_only, color: C.teal },
            { label: 'Pending', value: comp.pending, color: C.warn },
          ]} />
          <Legend items={[
            { label: 'Completed', color: C.good, value: num(comp.completed) },
            { label: 'Ready to file', color: C.info, value: num(comp.ready) },
            { label: 'ITR only pending', color: C.teal, value: num(comp.itr_only) },
            { label: 'Pending', color: C.warn, value: num(comp.pending) },
          ]} />
          {comp.items.length > 0 && (
            <div>
              <div className="ins-sub-head">Biggest filing backlogs</div>
              <HBars
                to={() => "/compliance"}
                max={Math.max(...comp.items.map((i) => i.applicable))}
                rows={comp.items.map((i) => ({ key: i.key, label: i.label, value: i.open, color: C.warn, tipTitle: `${i.label}: ${i.open} of ${i.applicable} clients still open` }))}
              />
            </div>
          )}
          <div className="ins-foot">
            <span><b className="tnum">{comp.fee_unpaid}</b> clients with annual fee unpaid</span>
            <span><b className="tnum">{d.registrations_open}</b> company registrations in progress</span>
          </div>
        </Panel>

        {/* ---- 4. money, growth, client base ---- */}
        <Panel title="From finished work to cash" meta={`${inrShort(moneyTotal)} in fees`} to={d.billing ? '/billing' : undefined} toLabel="Billing" className="ins-span-6">
          <div className="ins-flow">
            {[
              { label: 'Not invoiced', v: money.not_invoiced, n: money.not_invoiced_n, color: C.quiet, to: '/tasks?payment_status=Invoice+not+shared' },
              { label: 'Invoice shared, unpaid', v: money.pending, n: money.pending_n, color: C.warn, to: '/tasks?payment_status=Invoice+shared+%E2%80%93+payment+pending' },
              { label: 'Paid', v: money.paid, n: money.paid_n, color: C.good, to: '/tasks?payment_status=Payment+done' },
            ].map((s) => (
              <Link key={s.label} to={s.to} className="ins-flow-step">
                <span className="ins-flow-label"><span className="ins-key" style={{ background: s.color }} />{s.label}</span>
                <span className="ins-flow-value tnum">{inrShort(s.v)}</span>
                <span className="ins-flow-sub">{num(s.n)} tasks · {pct(s.v, moneyTotal)}%</span>
              </Link>
            ))}
          </div>
          <SegBar height={16} title="Fees on completed work" parts={[
            { label: 'Not invoiced', value: money.not_invoiced, color: C.quiet, display: inr(money.not_invoiced) },
            { label: 'Invoice shared, unpaid', value: money.pending, color: C.warn, display: inr(money.pending) },
            { label: 'Paid', value: money.paid, color: C.good, display: inr(money.paid) },
          ]} />
          <div className="ins-foot col">
            {money.pending > 0 && <span>Collect next: <b className="tnum">{inr(money.pending)}</b> across {money.pending_n} shared invoices</span>}
            {money.not_invoiced_n > 0 && <span>Raise invoices for <b className="tnum">{num(money.not_invoiced_n)}</b> finished tasks ({inr(money.not_invoiced)} in fees on record)</span>}
          </div>
          {money.receivables && money.receivables.total > 0 && (
            <div className="ins-aging">
              <div className="ins-sub-head">GST invoices outstanding by age · {inr(money.receivables.total)}</div>
              <HBars rows={money.receivables.buckets.map((b, i) => ({
                key: b.label, label: b.label, value: b.value, color: C.seq[Math.min(2, i)] , tipTitle: `${b.label}: ${inr(b.value)}`,
              }))} />
            </div>
          )}
        </Panel>

        <Panel title="Lead conversion" to="/leads" toLabel="Leads" className="ins-span-3">
          <div className="ins-big">
            <span className="tnum">{pct(d.leads.converted, d.leads.total)}%</span>
            <span className="muted">became clients</span>
          </div>
          <HBars
            max={d.leads.total}
            rows={[
              { key: 'captured', label: 'Captured', value: d.leads.total, color: C.seq[0], tipTitle: 'Leads captured' },
              { key: 'worked', label: 'Worked on', value: workedLeads, color: C.seq[1], tipTitle: 'Assigned or converted' },
              { key: 'converted', label: 'Converted', value: d.leads.converted, color: C.seq[2], tipTitle: 'Converted to clients' },
            ]}
          />
          <div className="ins-foot col">
            <span><b className="tnum">{d.leads.new}</b> new waiting · <b className="tnum">{d.leads.dropped}</b> dropped</span>
            <span>Top source: <b>{d.leads.sources[0]?.label ?? '—'}</b></span>
          </div>
        </Panel>

        <Panel title="Client mix" to="/clients" toLabel="Clients" className="ins-span-3">
          {d.clients.mix.length ? (
            <HBars rows={d.clients.mix.slice(0, 6).map((m) => ({ key: m.label, label: <span className="ins-ellipsis" title={m.label}>{m.label}</span>, value: m.value, color: C.info, tipTitle: m.label }))} />
          ) : <div className="ins-empty">No active clients yet.</div>}
          <div className="ins-foot col">
            <span><b className="tnum">{d.clients.new30}</b> onboarded in 30 days · <b className="tnum">{d.clients.left}</b> left</span>
          </div>
        </Panel>
      </div>
    </>
  );
}
