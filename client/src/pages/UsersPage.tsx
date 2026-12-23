import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, ShieldOff } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime } from '../lib/format';
import type { PermissionKey, UserRecord } from '../lib/types';
import { ErrorBox, LoadingTable, Modal, PageHead, StaffAvatar, StatusPill } from '../components/ui';

interface UsersResponse {
  users: UserRecord[];
  limits: { admins: number; users: number };
}

export function UsersPage() {
  const { meta, user: me } = useAuth();
  const qc = useQueryClient();
  const [modalUser, setModalUser] = useState<UserRecord | 'new' | null>(null);
  const [pwUser, setPwUser] = useState<UserRecord | null>(null);
  const resetMfa = useMutation({
    mutationFn: (id: number) => api(`/users/${id}/reset-mfa`, { method: 'POST', body: {} }),
    onSuccess: () => {
      toast.success('Two-step sign-in reset');
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const q = useQuery({
    queryKey: ['users'],
    queryFn: () => api<UsersResponse>('/users'),
  });

  const users = q.data?.users || [];
  const limits = q.data?.limits || { admins: 2, users: 20 };
  const activeAdmins = users.filter((u) => u.role === 'admin' && u.active).length;
  const activeUsers = users.filter((u) => u.role === 'user' && u.active).length;
  const userName = (id: number | null) => users.find((u) => u.id === id)?.name || '—';

  return (
    <div className="page stack">
      <PageHead
        title="Users & rights"
        actions={
          <button type="button" className="btn primary" onClick={() => setModalUser('new')}>
            <Plus size={15} strokeWidth={1.5} />
            <span>New user</span>
          </button>
        }
      />

      <div className="kpis">
        <div className="kpi">
          <div className="v">
            {activeAdmins} / {limits.admins}
          </div>
          <div className="k">Active admin logins</div>
        </div>
        <div className="kpi">
          <div className="v">
            {activeUsers} / {limits.users}
          </div>
          <div className="k">Active staff logins</div>
        </div>
        <div className="kpi">
          <div className="v">{users.filter((u) => u.permissions.includes('view_sensitive') || u.role === 'admin').length}</div>
          <div className="k">Can reveal portal logins</div>
        </div>
      </div>

      <div className="panel">
        {q.error && (
          <div className="panel-body">
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isLoading ? (
          <LoadingTable cols={7} rows={6} />
        ) : (
          <div className="table-wrap">
            <table className="t dense">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Designation</th>
                  <th>Reporting to</th>
                  <th>Rights</th>
                  <th>Status</th>
                  <th>Two-step</th>
                  <th>Last login</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="row" style={{ gap: 9 }}>
                        <StaffAvatar name={u.name} size={26} />
                        <div>
                          <div style={{ fontWeight: 500 }}>
                            {u.name} {u.id === me?.id && <span className="small muted">(you)</span>}
                          </div>
                          <div className="small muted">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <StatusPill value={u.role === 'admin' ? 'Admin' : 'Staff'} tone={u.role === 'admin' ? 'accent' : 'neutral'} />
                    </td>
                    <td>{u.designation || '—'}</td>
                    <td>{userName(u.reporting_to)}</td>
                    <td className="wrap">
                      {u.role === 'admin' ? (
                        <span className="pill info">All rights (admin)</span>
                      ) : (
                        <div className="row wrap" style={{ gap: 4 }}>
                          {u.permissions.map((p) => (
                            <span key={p} className="pill" style={{ fontSize: 11.5 }} title={p}>
                              {RIGHT_LABELS[p] || p}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusPill value={u.active ? 'Active' : 'Left'} />
                    </td>
                    <td>
                      <StatusPill value={u.mfa_enabled ? 'On' : 'Off'} tone={u.mfa_enabled ? 'good' : 'neutral'} />
                    </td>
                    <td className="small tnum nowrap">{fmtDateTime(u.last_login_at)}</td>
                    <td>
                      <div className="row">
                        <button type="button" className="btn ghost sm" onClick={() => setModalUser(u)}>
                          Edit
                        </button>
                        <button type="button" className="btn ghost sm" title="Reset password" onClick={() => setPwUser(u)}>
                          <KeyRound size={13} />
                        </button>
                        {u.mfa_enabled && (
                          <button
                            type="button"
                            className="btn ghost sm"
                            title="Reset two-step sign-in (lost phone)"
                            onClick={() => {
                              if (window.confirm(`Reset two-step sign-in for ${u.name}? They will sign in with their password only until they set it up again.`))
                                resetMfa.mutate(u.id);
                            }}
                          >
                            <ShieldOff size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <UserFormModal
        target={modalUser}
        users={users}
        permissionsList={meta?.permissions || []}
        onClose={() => setModalUser(null)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ['users'] });
          qc.invalidateQueries({ queryKey: ['meta'] });
        }}
      />

      <ResetPasswordModal target={pwUser} onClose={() => setPwUser(null)} />
    </div>
  );
}

const RIGHT_LABELS: Record<string, string> = {
  view_all: 'View all',
  create: 'Create',
  edit: 'Edit',
  reassign: 'Reassign',
  delete: 'Delete',
  view_sensitive: 'Reveal logins',
  edit_sensitive: 'Edit logins',
  billing: 'Billing',
  send_reminders: 'Reminders',
  export: 'Export',
  import: 'Import',
};

// Starting points for the section 9 "rights matrix"; admins can still tick or untick any right afterwards.
const RIGHT_PRESETS: { label: string; hint: string; perms: PermissionKey[] }[] = [
  { label: 'Intern', hint: 'Own work only; can update tasks but not billing', perms: ['create', 'edit'] },
  { label: 'Associate', hint: 'Standard staff rights', perms: ['view_all', 'create', 'edit', 'billing', 'send_reminders', 'export'] },
  {
    label: 'Senior',
    hint: 'Associate + reassign, reveal portal logins, import',
    perms: ['view_all', 'create', 'edit', 'reassign', 'view_sensitive', 'edit_sensitive', 'billing', 'send_reminders', 'export', 'import'],
  },
  { label: 'Accounts', hint: 'Billing and reminders across all clients', perms: ['view_all', 'billing', 'send_reminders', 'export'] },
];
const samePerms = (a: PermissionKey[], b: PermissionKey[]) => a.length === b.length && a.every((k) => b.includes(k));

function UserFormModal({
  target,
  users,
  permissionsList,
  onClose,
  onSaved,
}: {
  target: UserRecord | 'new' | null;
  users: UserRecord[];
  permissionsList: { key: PermissionKey; label: string; hint?: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = target === 'new';
  const u = target && target !== 'new' ? target : null;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [role, setRole] = useState<'admin' | 'user'>('user');
  const [designation, setDesignation] = useState('');
  const [reportingTo, setReportingTo] = useState('');
  const [active, setActive] = useState(true);
  const [password, setPassword] = useState('');
  const [perms, setPerms] = useState<PermissionKey[]>(['view_all', 'create', 'edit', 'billing', 'send_reminders', 'export']);

  useEffect(() => {
    if (!target) return;
    setName(u?.name || '');
    setEmail(u?.email || '');
    setMobile(u?.mobile || '');
    setRole(u?.role || 'user');
    setDesignation(u?.designation || '');
    setReportingTo(u?.reporting_to ? String(u.reporting_to) : '');
    setActive(u ? !!u.active : true);
    setPassword('');
    setPerms(u ? u.permissions : ['view_all', 'create', 'edit', 'billing', 'send_reminders', 'export']);
  }, [target, u]);

  const mut = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        name,
        email,
        mobile: mobile || null,
        role,
        designation: designation || null,
        reporting_to: reportingTo ? Number(reportingTo) : null,
        permissions: perms,
      };
      if (isNew) body.password = password;
      else body.active = active;
      return isNew ? api('/users', { method: 'POST', body }) : api(`/users/${u!.id}`, { method: 'PATCH', body });
    },
    onSuccess: () => {
      toast.success(isNew ? 'User created' : 'User updated');
      onSaved();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePerm = (k: PermissionKey) =>
    setPerms((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  if (!target) return null;
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={isNew ? 'Create user' : `Edit user · ${u!.name}`}
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim() || !email.trim()} onClick={() => mut.mutate()}>
            {isNew ? 'Create user' : 'Save changes'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g2">
          <div className="field">
            <label className="req">Full name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label className="req">Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        </div>
        <div className="grid g3">
          <div className="field">
            <label>Mobile</label>
            <input className="input mono" value={mobile} onChange={(e) => setMobile(e.target.value)} />
          </div>
          <div className="field">
            <label>Designation</label>
            <input className="input" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Associate / Senior / Intern" />
          </div>
          <div className="field">
            <label>Reporting to</label>
            <select className="input" value={reportingTo} onChange={(e) => setReportingTo(e.target.value)}>
              <option value="">—</option>
              {users
                .filter((x) => x.active && x.id !== u?.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="grid g2">
          <div className="field">
            <label>Role</label>
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as any)}>
              <option value="user">Staff user (up to 20)</option>
              <option value="admin">Admin (up to 2)</option>
            </select>
          </div>
          {isNew ? (
            <div className="field">
              <label className="req">Temporary password</label>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min 8 chars, letters + numbers" />
            </div>
          ) : (
            <div className="field">
              <label>Account status</label>
              <label className="check">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                <span>Active (can sign in)</span>
              </label>
            </div>
          )}
        </div>

        {role === 'user' && (
          <div className="panel" style={{ padding: 12 }}>
            <div className="stack-sm">
              <h4>Individual user rights</h4>
              <div className="row wrap" role="group" aria-label="Rights presets">
                <span className="small muted">Start from:</span>
                {RIGHT_PRESETS.map((pr) => (
                  <button
                    key={pr.label}
                    type="button"
                    className={`btn sm${samePerms(perms, pr.perms) ? ' primary' : ''}`}
                    title={pr.hint}
                    aria-pressed={samePerms(perms, pr.perms)}
                    onClick={() => setPerms(pr.perms)}
                  >
                    {pr.label}
                  </button>
                ))}
              </div>
              <div className="grid g2">
                {permissionsList.map((p) => (
                  <label key={p.key} className="check" style={{ alignItems: 'flex-start' }}>
                    <input type="checkbox" checked={perms.includes(p.key)} onChange={() => togglePerm(p.key)} />
                    <span>
                      <div>{p.label}</div>
                      {p.hint && <div className="small muted">{p.hint}</div>}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ target, onClose }: { target: UserRecord | null; onClose: () => void }) {
  const [pw, setPw] = useState('');
  useEffect(() => {
    if (target) setPw('');
  }, [target]);

  const mut = useMutation({
    mutationFn: () => api(`/users/${target!.id}/reset-password`, { method: 'POST', body: { password: pw } }),
    onSuccess: () => {
      toast.success('Password reset; user will be asked to change it on next login');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!target) return null;
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={`Reset password · ${target.name}`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || pw.length < 8} onClick={() => mut.mutate()}>
            Reset password
          </button>
        </>
      }
    >
      <div className="field">
        <label className="req">New temporary password</label>
        <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <span className="hint">Minimum 8 characters with letters and numbers. Existing sessions will be signed out.</span>
      </div>
    </Modal>
  );
}
