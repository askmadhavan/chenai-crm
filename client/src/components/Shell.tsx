import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  BellRing,
  ChevronDown,
  Building2,
  CheckSquare,
  ClipboardCheck,
  Inbox,
  KeyRound,
  Landmark,
  LayoutGrid,
  ListTodo,
  LogOut,
  Menu,
  ReceiptText,
  Receipt,
  Search,
  ShieldCheck,
  CalendarDays,
  ChartColumn,
  Activity,
  ShieldAlert,
  SlidersHorizontal,
  UsersRound,
  HelpCircle,
  Gauge,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BrandMark, Modal, StaffAvatar, StatusPill } from './ui';
import { TwoStepModal } from './TwoStepModal';
import { CalendarFeedModal } from './Extras';
import { NotificationBell } from './Platform';

interface SearchResponse {
  clients?: { id: number; name: string; lead_code: string; entity_type: string; status: string }[];
  leads?: { id: number; name: string; lead_code: string; status: string; source: string }[];
  tasks?: { id: number; reference_no: string; nature_of_work: string; status: string; client_name: string | null; lead_code: string | null }[];
}

interface NavCounts {
  mine: unknown[];
  leads: { new: number };
}

export function Shell() {
  const { user, meta, isAdmin, logout, refreshAuth, can } = useAuth();
  const [mfaOpen, setMfaOpen] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('crm.nav.collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleNav = () => {
    if (window.matchMedia('(max-width: 860px)').matches) {
      setNavOpen((v) => !v);
      return;
    }
    setCollapsed((v) => {
      try {
        localStorage.setItem('crm.nav.collapsed', v ? '0' : '1');
      } catch {
        /* storage unavailable */
      }
      return !v;
    });
  };
  const [q, setQ] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const [curPw, setCurPw] = useState('');
  const [nextPw, setNextPw] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const nav = useNavigate();

  useEffect(() => {
    setNavOpen(false);
    setSearchFocused(false);
    setUserMenuOpen(false);
  }, [loc.pathname, loc.search]);

  useEffect(() => {
    if (user?.must_change_password) setPwOpen(true);
  }, [user?.must_change_password]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (
        e.key === '/' &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName || '')
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchFocused(false);
        setNavOpen(false);
        setUserMenuOpen(false);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, []);

  const countsQ = useQuery({
    queryKey: ['overview'],
    queryFn: () => api<NavCounts>('/overview'),
    staleTime: 30_000,
  });

  const trimmed = q.trim();
  const searchQ = useQuery({
    queryKey: ['search', trimmed],
    queryFn: () => api<SearchResponse>(`/search${qs({ q: trimmed })}`),
    enabled: trimmed.length >= 2,
    staleTime: 10_000,
  });

  const pwMut = useMutation({
    mutationFn: () => api('/auth/password', { method: 'POST', body: { current: curPw, next: nextPw } }),
    onSuccess: async () => {
      toast.success('Password updated');
      setCurPw('');
      setNextPw('');
      setPwOpen(false);
      await refreshAuth();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const clients = searchQ.data?.clients || [];
  const leads = searchQ.data?.leads || [];
  const tasks = searchQ.data?.tasks || [];
  const hasResults = clients.length > 0 || leads.length > 0 || tasks.length > 0;

  const myOpenCount = countsQ.data?.mine?.length || 0;
  const newLeadCount = countsQ.data?.leads?.new || 0;

  return (
    <div className={`shell${collapsed ? ' nav-collapsed' : ''}`}>
        <header className="topbar">
          <button
            type="button"
            className="btn ghost icon menu-btn"
            onClick={toggleNav}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-expanded={!collapsed}
          >
            <Menu size={18} strokeWidth={1.5} />
          </button>
          <Link to="/" className="brand">
            <BrandMark size={24} inverse />
            <span>{meta?.firmName || 'Earendil'} CRM</span>
          </Link>

          <div className="search" ref={searchWrapRef}>
            <Search size={15} strokeWidth={1.5} />
            <input
              ref={searchInputRef}
              className="input"
              value={q}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setQ(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="Search client, lead code, PAN, GSTIN, CIN, task ref…"
              aria-label="Global search"
            />
            <kbd>/</kbd>

            {searchFocused && trimmed.length >= 2 && (
              <div className="search-pop">
                {searchQ.isLoading && <div className="small muted" style={{ padding: 8 }}>Searching…</div>}
                {!searchQ.isLoading && !hasResults && (
                  <div className="small muted" style={{ padding: 8 }}>No matching clients, leads, or tasks.</div>
                )}
                {clients.length > 0 && (
                  <>
                    <div className="grp">Clients</div>
                    {clients.map((c) => (
                      <Link
                        key={`c-${c.id}`}
                        to={`/clients/${c.id}`}
                        onClick={() => {
                          setSearchFocused(false);
                          setQ('');
                        }}
                      >
                        <span className="code strong">{c.lead_code}</span>
                        <span style={{ fontWeight: 500 }}>{c.name}</span>
                        <span className="spacer" />
                        <span className="small muted">{c.entity_type}</span>
                      </Link>
                    ))}
                  </>
                )}
                {leads.length > 0 && (
                  <>
                    <div className="grp">Leads</div>
                    {leads.map((l) => (
                      <Link
                        key={`l-${l.id}`}
                        to={`/leads?open=${l.id}`}
                        onClick={() => {
                          setSearchFocused(false);
                          setQ('');
                        }}
                      >
                        <span className="code strong">{l.lead_code}</span>
                        <span style={{ fontWeight: 500 }}>{l.name}</span>
                        <span className="spacer" />
                        <StatusPill value={l.status} />
                      </Link>
                    ))}
                  </>
                )}
                {tasks.length > 0 && (
                  <>
                    <div className="grp">Tasks</div>
                    {tasks.map((t) => (
                      <a
                        key={`t-${t.id}`}
                        href={`/tasks?open=${t.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          setSearchFocused(false);
                          setQ('');
                          nav(`/tasks?open=${t.id}`);
                        }}
                      >
                        <span className="code strong">{t.reference_no}</span>
                        <span style={{ fontWeight: 500 }}>{t.nature_of_work}</span>
                        <span className="small muted">{t.client_name}</span>
                        <span className="spacer" />
                        <StatusPill value={t.status} />
                      </a>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="spacer" />

          <NotificationBell />
          <button
            type="button"
            className="appbar-icon"
            onClick={() => setGuideOpen(true)}
            title="Help: how Earendil CRM works"
            aria-label="Help"
          >
            <HelpCircle size={18} strokeWidth={1.5} />
          </button>
          <div className="user-menu" ref={userMenuRef}>
            <button
              type="button"
              className="user-btn"
              aria-haspopup="menu"
              aria-expanded={userMenuOpen}
              onClick={() => setUserMenuOpen((v) => !v)}
            >
              <StaffAvatar name={user?.name} size={30} />
              <span className="who">
                <b>{user?.name}</b>
                <span>{user?.role === 'admin' ? 'Administrator' : 'Staff'}</span>
              </span>
              <ChevronDown size={14} strokeWidth={1.75} className="faint" />
            </button>
            {userMenuOpen && (
              <div className="menu-pop" role="menu">
                <div className="menu-head">
                  <div style={{ fontWeight: 500 }}>{user?.name}</div>
                  <div className="small muted">{user?.email}</div>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setPwOpen(true);
                  }}
                >
                  <KeyRound size={15} strokeWidth={1.5} />
                  <span>Change password</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setMfaOpen(true);
                  }}
                >
                  <ShieldCheck size={15} strokeWidth={1.5} />
                  <span>Two-step sign-in{user?.mfa_enabled ? ' (on)' : ''}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setCalOpen(true);
                  }}
                >
                  <CalendarDays size={15} strokeWidth={1.5} />
                  <span>Calendar sync</span>
                </button>
                <button type="button" role="menuitem" className="danger" onClick={() => logout()}>
                  <LogOut size={15} strokeWidth={1.5} />
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </div>
        </header>
      {navOpen && <div className="overlay nav-overlay" onClick={() => setNavOpen(false)} />}
      <aside className={`sidebar${navOpen ? ' open' : ''}`} aria-label="Main navigation">
        <nav className="nav">
          <div className="nav-group">
            <div className="nav-label">Workspace</div>
            <NavLink to="/" end title={collapsed ? 'Overview' : undefined}>
              <LayoutGrid size={16} strokeWidth={1.5} />
              <span>Overview</span>
            </NavLink>
            <NavLink to="/insights" title={collapsed ? 'Insights' : undefined}>
              <Gauge size={16} strokeWidth={1.5} />
              <span>Insights</span>
            </NavLink>
            <NavLink to="/my-tasks" title={collapsed ? 'My tasks' : undefined}>
              <ListTodo size={16} strokeWidth={1.5} />
              <span>My tasks</span>
              {myOpenCount > 0 && <span className="count">{myOpenCount}</span>}
            </NavLink>
            <NavLink to="/tasks" title={collapsed ? 'All tasks' : undefined}>
              <CheckSquare size={16} strokeWidth={1.5} />
              <span>All tasks</span>
            </NavLink>
            <NavLink to="/leads" title={collapsed ? 'Leads' : undefined}>
              <Inbox size={16} strokeWidth={1.5} />
              <span>Leads</span>
              {newLeadCount > 0 && <span className="count alert">{newLeadCount}</span>}
            </NavLink>
            <NavLink to="/registrations" title={collapsed ? 'Registrations' : undefined}>
              <Landmark size={16} strokeWidth={1.5} />
              <span>Registrations</span>
            </NavLink>
            <NavLink to="/clients" title={collapsed ? 'Clients' : undefined}>
              <Building2 size={16} strokeWidth={1.5} />
              <span>Clients</span>
            </NavLink>
            {can('billing') && (
              <NavLink to="/billing" title={collapsed ? 'Billing' : undefined}>
                <Receipt size={16} strokeWidth={1.5} />
                <span>Billing</span>
              </NavLink>
            )}
            <NavLink to="/reports" title={collapsed ? 'Reports' : undefined}>
              <ChartColumn size={16} strokeWidth={1.5} />
              <span>Reports</span>
            </NavLink>
          </div>

          <div className="nav-group">
            <div className="nav-label">Compliance</div>
            <NavLink to="/gst" title={collapsed ? 'GST returns' : undefined}>
              <ReceiptText size={16} strokeWidth={1.5} />
              <span>GST returns</span>
            </NavLink>
            <NavLink to="/compliance" title={collapsed ? 'Annual compliance' : undefined}>
              <ClipboardCheck size={16} strokeWidth={1.5} />
              <span>Annual compliance</span>
            </NavLink>
            <NavLink to="/reminders" title={collapsed ? 'Reminders' : undefined}>
              <BellRing size={16} strokeWidth={1.5} />
              <span>Reminders</span>
            </NavLink>
          </div>

          {isAdmin && (
            <div className="nav-group">
              <div className="nav-label">Administration</div>
              <NavLink to="/users" title={collapsed ? 'Users & rights' : undefined}>
                <UsersRound size={16} strokeWidth={1.5} />
                <span>Users & rights</span>
              </NavLink>
              <NavLink to="/settings" title={collapsed ? 'Settings & channels' : undefined}>
                <SlidersHorizontal size={16} strokeWidth={1.5} />
                <span>Settings & channels</span>
              </NavLink>
              <NavLink to="/audit" title={collapsed ? 'Audit log' : undefined}>
                <ShieldAlert size={16} strokeWidth={1.5} />
                <span>Audit log</span>
              </NavLink>
              <NavLink to="/system" title={collapsed ? 'System' : undefined}>
                <Activity size={16} strokeWidth={1.5} />
                <span>System</span>
              </NavLink>
            </div>
          )}
        </nav>

      </aside>
      <main className="sheet">
        {meta?.demo && (
          <div className="demo-strip" role="note">
            <strong>Demo environment.</strong> All clients and figures are sample data. Changes you make may be reset, and
            no WhatsApp or email messages are sent.
          </div>
        )}
          <Outlet />
      </main>

      <Modal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        title="Earendil CRM · End-to-End Guide"
        large
        footer={
          <button type="button" className="btn primary" onClick={() => setGuideOpen(false)}>
            Got it
          </button>
        }
      >
        <div className="stack">
          <div className="stack-sm">
            <h3>1. Lead-to-Payment Lifecycle</h3>
            <div className="stepper">
              <span className="step-item done">
                <span className="step-dot">1</span>
                <span>Capture Lead (auto LD code)</span>
              </span>
              <span className="step-sep">→</span>
              <span className="step-item current">
                <span className="step-dot">2</span>
                <span>Assign Service & Advance</span>
              </span>
              <span className="step-sep">→</span>
              <span className="step-item current">
                <span className="step-dot">3</span>
                <span>Link / Convert to Entity</span>
              </span>
              <span className="step-sep">→</span>
              <span className="step-item current">
                <span className="step-dot">4</span>
                <span>Complete Task → Auto Billing</span>
              </span>
              <span className="step-sep">→</span>
              <span className="step-item done">
                <span className="step-dot">5</span>
                <span>Invoice & Payment Done</span>
              </span>
            </div>
          </div>

          <div className="stack-sm">
            <h3>2. What Updates Automatically (marked with a blue auto dot)</h3>
            <table className="t dense">
              <thead>
                <tr>
                  <th>When this happens</th>
                  <th>System updates automatically</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ fontWeight: 500 }}>Lead created (manual, WhatsApp, email)</td>
                  <td>Generates immutable <span className="mono">LD-YYMM-NNNN</span> code carried across entities, tasks & invoices</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 500 }}>Task marked Completed</td>
                  <td>Activates payment status as <span className="pill warn">Invoice not shared</span></td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 500 }}>INC-20A / ADT-1 completed</td>
                  <td>Updates Client Master INC-20A & Auditor Appointment period automatically</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 500 }}>Any filing task completed</td>
                  <td>Updates GST Dashboard month, Compliance Tracker cell, Services Handled, and Overall status</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 500 }}>Portal login revealed</td>
                  <td>Encrypted logins unmasked only for authorised staff; every view logged in Audit Log</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="row wrap" style={{ gap: 8 }}>
            <Link className="btn sm" to="/leads" onClick={() => setGuideOpen(false)}>
              Go to Leads
            </Link>
            <Link className="btn sm" to="/registrations" onClick={() => setGuideOpen(false)}>
              Company Registrations
            </Link>
            <Link className="btn sm" to="/tasks" onClick={() => setGuideOpen(false)}>
              Tasks & Billing
            </Link>
            <Link className="btn sm" to="/clients" onClick={() => setGuideOpen(false)}>
              Clients Master
            </Link>
            <Link className="btn sm" to="/gst" onClick={() => setGuideOpen(false)}>
              GST Tracker
            </Link>
            <Link className="btn sm" to="/compliance" onClick={() => setGuideOpen(false)}>
              Annual Compliance
            </Link>
            <Link className="btn sm" to="/reminders" onClick={() => setGuideOpen(false)}>
              Reminders
            </Link>
          </div>
        </div>
      </Modal>

      <Modal
        open={pwOpen}
        onClose={() => {
          if (!user?.must_change_password) setPwOpen(false);
        }}
        title={user?.must_change_password ? 'Change your temporary password' : 'Change password'}
        footer={
          <>
            {!user?.must_change_password && (
              <button type="button" className="btn" onClick={() => setPwOpen(false)}>
                Cancel
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={pwMut.isPending || !curPw || !nextPw}
              onClick={() => pwMut.mutate()}
            >
              {pwMut.isPending ? 'Saving…' : 'Update password'}
            </button>
          </>
        }
      >
        <div className="stack-sm">
          {user?.must_change_password ? (
            <div className="callout warn">
              Please set a personal password before continuing. Use at least 8 characters with letters and numbers.
            </div>
          ) : null}
          <div className="field">
            <label className="req">Current password</label>
            <input className="input" type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} />
          </div>
          <div className="field">
            <label className="req">New password</label>
            <input className="input" type="password" value={nextPw} onChange={(e) => setNextPw(e.target.value)} />
            <span className="hint">Minimum 8 characters, including letters and numbers.</span>
          </div>
        </div>
      </Modal>
      <CalendarFeedModal open={calOpen} onClose={() => setCalOpen(false)} />
      <TwoStepModal
        open={mfaOpen || (!!user?.mfa_setup_required && !user?.must_change_password)}
        forced={!!user?.mfa_setup_required}
        onClose={() => setMfaOpen(false)}
      />
    </div>
  );
}
