import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Inbox,
  Info,
  Minus,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { avatarTone, initials, statusTone, type Tone } from '../lib/format';

/** Bespoke Earendil Ledger + Starlight Monogram (never a black square with a single letter). */
export function BrandMark({ size = 26, inverse }: { size?: number; inverse?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <rect width="28" height="28" rx="5" fill={inverse ? '#FFFFFF' : '#0A3D91'} />
      <path d="M7.5 8.5H19.5" stroke={inverse ? '#0A2A66' : '#FFFFFF'} strokeWidth="2" strokeLinecap="round" />
      <path d="M7.5 14H15.5" stroke={inverse ? '#0A2A66' : '#FFFFFF'} strokeWidth="2" strokeLinecap="round" />
      <path d="M7.5 19.5H19.5" stroke={inverse ? '#0A2A66' : '#FFFFFF'} strokeWidth="2" strokeLinecap="round" />
      <circle cx="20" cy="14" r="2.2" fill="#F2A93B" />
    </svg>
  );
}

export function StaffAvatar({ name, size = 26 }: { name?: string | null; size?: number }) {
  const tone = avatarTone(name);
  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        background: tone.bg,
        color: tone.ink,
        borderColor: 'transparent',
        fontSize: size <= 24 ? 10.5 : 11.5,
      }}
    >
      {initials(name)}
    </span>
  );
}

export function CopyCode({ value, strong }: { value?: string | null; strong?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="faint">—</span>;
  return (
    <button
      type="button"
      className={`copy-chip${strong ? ' strong' : ''}`}
      style={{ color: strong ? 'var(--text)' : undefined, fontWeight: strong ? 500 : undefined }}
      title={`Copy ${value}`}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(value);
        setCopied(true);
        toast.success(`Copied ${value}`);
        setTimeout(() => setCopied(false), 1200);
      }}
    >
      <span>{value}</span>
      {copied ? <Check size={11} strokeWidth={2} /> : <Copy size={11} strokeWidth={1.5} />}
    </button>
  );
}

export function StatusPill({
  value,
  tone,
  na,
  auto,
}: {
  value?: string | null;
  tone?: Tone;
  na?: boolean;
  auto?: boolean;
}) {
  if (na || value === 'NA' || value === '—') {
    return (
      <span className="pill na">
        <Minus size={12} strokeWidth={1.5} />
        <span>{value || '–'}</span>
      </span>
    );
  }
  if (!value) {
    return <span className="faint">—</span>;
  }
  const t = tone ?? statusTone(value);
  // Neutral values (entity type, source, plain labels) read as a quiet tag; states read as a coloured dot + text.
  if (t === 'neutral' || t === 'accent') {
    return (
      <span className="pill" title={auto ? 'Set automatically by the system' : undefined}>
        {value}
      </span>
    );
  }
  return (
    <span className={`status s-${t}`} title={auto ? 'Set automatically by the system' : undefined}>
      <span className="status-dot" aria-hidden="true" />
      <span>{value}</span>
    </span>
  );
}

export function AutoMark({ label = 'auto', title }: { label?: string; title?: string }) {
  return (
    <span className="auto-mark" title={title || 'Set automatically from completed tasks or master rules'}>
      <Zap size={11} strokeWidth={2} aria-hidden="true" />
      <span>{label === 'auto' ? 'Auto' : label}</span>
    </span>
  );
}

const ROUTE_META: { match: RegExp; section: string; sub?: string }[] = [
  { match: /^\/$/, section: 'Workspace', sub: 'Lead-to-payment pipeline, overdue work and team workload at a glance.' },
  { match: /^\/my-tasks/, section: 'Workspace', sub: 'Tasks assigned to you. Completing a task updates billing, the client master and the trackers automatically.' },
  { match: /^\/tasks/, section: 'Workspace', sub: 'Every task across the firm, with assignee, reporting manager, due date and payment stage.' },
  { match: /^\/leads/, section: 'Workspace', sub: 'Enquiries from manual entry, WhatsApp and email. Every lead gets a permanent lead code.' },
  { match: /^\/registrations/, section: 'Workspace', sub: 'New incorporations from enquiry to post-registration logins.' },
  { match: /^\/clients\/\d+/, section: 'Clients' },
  { match: /^\/clients/, section: 'Workspace', sub: 'Client master: entity details, directors, group structure and portal logins.' },
  { match: /^\/insights/, section: 'Workspace', sub: '' },
  { match: /^\/reports/, section: 'Workspace', sub: 'Build reports on revenue, collections, tasks and leads. Save them, share them or have them emailed.' },
  { match: /^\/billing/, section: 'Workspace', sub: 'GST invoices, payments received, work ready to bill and outstanding by age.' },
  { match: /^\/gst/, section: 'Compliance', sub: 'Month-wise GST return status per client. Filing tasks update this grid automatically.' },
  { match: /^\/compliance/, section: 'Compliance', sub: 'Annual compliance tracker by financial year, replacing the Accounting sheet.' },
  { match: /^\/reminders/, section: 'Compliance', sub: 'WhatsApp and email reminders, templates and the delivery log.' },
  { match: /^\/users/, section: 'Administration', sub: 'Up to 2 admins and 20 users, with rights set individually.' },
  { match: /^\/settings/, section: 'Administration', sub: 'Firm details, lead code format, reminder schedule, channels and catalogues.' },
  { match: /^\/system/, section: 'Administration', sub: 'Health, server errors, background jobs, webhooks, storage and backups.' },
  { match: /^\/audit/, section: 'Administration', sub: 'Every sign-in, credential view, export and change, with user and time.' },
];

export function PageHead({
  title,
  sub,
  actions,
  crumbs,
}: {
  title: React.ReactNode;
  sub?: React.ReactNode;
  actions?: React.ReactNode;
  crumbs?: { label: string; to?: string }[];
}) {
  const loc = useLocation();
  const meta = ROUTE_META.find((r) => r.match.test(loc.pathname));
  const trail = crumbs ?? (meta ? [{ label: meta.section, to: meta.section === 'Clients' ? '/clients' : undefined }] : []);
  const subtitle = sub;
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        {trail.length > 0 && (
          <nav className="crumbs" aria-label="Breadcrumb">
            {trail.map((c, i) => (
              <React.Fragment key={c.label}>
                {i > 0 && <span className="sep">/</span>}
                {c.to ? <Link to={c.to}>{c.label}</Link> : <span>{c.label}</span>}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1>{title}</h1>
        {subtitle && <div className="sub">{subtitle}</div>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  large,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  large?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className={`modal${large ? ' lg' : ''}`} role="dialog" aria-modal="true">
        <div className="ov-head">
          <h2>{title}</h2>
          <div className="spacer" />
          <button type="button" className="btn ghost sm icon" onClick={onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        <div className="ov-body">{children}</div>
        {footer && <div className="ov-foot">{footer}</div>}
      </div>
    </>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="drawer" role="dialog" aria-modal="true">
        <div className="ov-head">
          <div style={{ minWidth: 0 }}>
            <h2>{title}</h2>
            {subtitle && (
              <div className="small muted" style={{ marginTop: 2 }}>
                {subtitle}
              </div>
            )}
          </div>
          <div className="spacer" />
          <button type="button" className="btn ghost sm icon" onClick={onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        <div className="ov-body">{children}</div>
        {footer && <div className="ov-foot">{footer}</div>}
      </div>
    </>
  );
}

/** Origin-aware floating popover (Emil Kowalski principle: scales from trigger corner, never center). */
export function Popover({
  anchor,
  onClose,
  children,
}: {
  anchor: DOMRect | null;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!anchor) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  if (!anchor) return null;
  const openUp = anchor.bottom + 320 > window.innerHeight && anchor.top > 240;
  const top = openUp ? Math.max(8, anchor.top - 260) : Math.min(anchor.bottom + 4, window.innerHeight - 320);
  const left = Math.min(anchor.left, window.innerWidth - 316);
  const originY = openUp ? 'bottom' : 'top';
  const originX = anchor.left > window.innerWidth - 316 ? 'right' : 'left';

  return (
    <div
      ref={ref}
      className="popover"
      style={{
        top: Math.max(8, top),
        left: Math.max(8, left),
        transformOrigin: `${originY} ${originX}`,
      }}
    >
      {children}
    </div>
  );
}

export function LoadingTable({ cols = 6, rows = 6 }: { cols?: number; rows?: number }) {
  return (
    <div className="panel-body stack-sm">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, j) => (
            <div key={j} className="skel" style={{ width: j === 0 ? '82%' : '62%' }} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  desc,
  action,
}: {
  title: string;
  desc?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <Inbox size={24} strokeWidth={1.5} />
      <h3>{title}</h3>
      {desc && (
        <p className="small" style={{ maxWidth: 420 }}>
          {desc}
        </p>
      )}
      {action}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof Error ? error.message : String(error || 'Failed to load');
  return (
    <div className="error-box">
      <AlertCircle size={18} strokeWidth={1.5} style={{ flex: 'none', marginTop: 2 }} />
      <div style={{ flex: 1 }}>
        <strong>Unable to load data</strong>
        <div className="small">{msg}</div>
      </div>
      {onRetry && (
        <button type="button" className="btn sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Pagination({
  page,
  limit,
  total,
  pages,
  onPage,
  onLimit,
}: {
  page: number;
  limit: number;
  total: number;
  pages: number;
  onPage: (p: number) => void;
  onLimit?: (l: number) => void;
}) {
  if (!total) return null;
  const start = (page - 1) * limit + 1;
  const end = Math.min(total, page * limit);
  return (
    <div className="pager">
      <div className="mono small">
        Showing <strong>{start.toLocaleString('en-IN')}</strong>–<strong>{end.toLocaleString('en-IN')}</strong> of{' '}
        <strong>{total.toLocaleString('en-IN')}</strong> records
      </div>
      <div className="pager-controls">
        {onLimit && (
          <select
            className="input sm"
            style={{ width: 'auto' }}
            value={limit}
            aria-label="Rows per page"
            onChange={(e) => onLimit(Number(e.target.value))}
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
          </select>
        )}
        <button
          type="button"
          className="btn sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
          <span>Prev</span>
        </button>
        <span className="mono small">
          Page {page.toLocaleString('en-IN')} / {Math.max(1, pages).toLocaleString('en-IN')}
        </span>
        <button
          type="button"
          className="btn sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <span>Next</span>
          <ChevronRight size={14} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}
