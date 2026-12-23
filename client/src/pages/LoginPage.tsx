import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BellRing, ClipboardCheck, Inbox, LockKeyhole } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BrandMark } from '../components/ui';

export function LoginPage() {
  const { refreshAuth } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const demoQ = useQuery({
    queryKey: ['auth-demo'],
    queryFn: () => api<{ demo: boolean; password?: string; accounts?: { role: string; email: string }[] }>('/auth/demo'),
    staleTime: Infinity,
    retry: 0,
  });
  const demo = demoQ.data?.demo ? demoQ.data : null;

  const mut = useMutation({
    mutationFn: () => api<{ mfa_required?: boolean; mfa_token?: string }>('/auth/login', { method: 'POST', body: { email, password } }),
    onSuccess: async (r) => {
      setErr('');
      if (r.mfa_required && r.mfa_token) {
        setMfaToken(r.mfa_token);
        setCode('');
        return;
      }
      await refreshAuth();
    },
    onError: (e: Error) => setErr(e.message),
  });
  const mfaMut = useMutation({
    mutationFn: () => api('/auth/mfa', { method: 'POST', body: { mfa_token: mfaToken, code } }),
    onSuccess: async () => {
      setErr('');
      await refreshAuth();
    },
    onError: (e: any) => {
      setErr(e.message);
      if (e.status === 401) { setMfaToken(null); setPassword(''); }
    },
  });

  return (
    <div className="login-wrap">
      <div className="login-side">
        <div className="login-brand">
          <BrandMark size={30} />
          <span>Earendil CRM</span>
        </div>

        <div className="stack" style={{ gap: 32 }}>
          <div>
            <h1>Clients, tasks, filings and billing in one system.</h1>
            <p style={{ marginTop: 12, maxWidth: 480, lineHeight: 1.6 }}>
              Compliance status is derived from the work your team completes, so the trackers stay current without manual updates.
            </p>
          </div>
          <ul className="login-points">
            <li>
              <span className="ic"><Inbox size={15} strokeWidth={1.75} /></span>
              <div><b>Lead to payment</b><span>Every enquiry gets a permanent lead code that follows the client to billing.</span></div>
            </li>
            <li>
              <span className="ic"><ClipboardCheck size={15} strokeWidth={1.75} /></span>
              <div><b>Automatic compliance tracking</b><span>Completed INC-20A, ADT-1, GST and ROC tasks update the dashboards.</span></div>
            </li>
            <li>
              <span className="ic"><BellRing size={15} strokeWidth={1.75} /></span>
              <div><b>WhatsApp and email reminders</b><span>Templates for pending documents, payments and due dates.</span></div>
            </li>
          </ul>
        </div>

        <div className="login-foot">
          <LockKeyhole size={14} strokeWidth={1.5} />
          <span>Portal logins are encrypted and every view is audited.</span>
        </div>
      </div>

      <div className="login-form">
        <div className="login-card">
          {mfaToken ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (code.trim()) mfaMut.mutate();
              }}
            >
              <div className="login-card-brand">
                <BrandMark size={28} />
                <span>Earendil CRM</span>
              </div>
              <div>
                <h2>Two-step sign-in</h2>
                <p className="muted" style={{ marginTop: 6 }}>
                  Enter the 6-digit code from your authenticator app, or one of your recovery codes.
                </p>
              </div>
              {err && (
                <div className="error-box">
                  <span className="small">{err}</span>
                </div>
              )}
              <div className="field">
                <label htmlFor="login-code">Code</label>
                <input
                  id="login-code"
                  className="input mono"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  maxLength={11}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  style={{ fontSize: 18, letterSpacing: '0.2em' }}
                />
              </div>
              <button type="submit" className="btn primary" style={{ height: 40, fontSize: 14 }} disabled={mfaMut.isPending}>
                {mfaMut.isPending ? 'Checking…' : 'Verify'}
              </button>
              <button type="button" className="btn ghost" onClick={() => { setMfaToken(null); setErr(''); }}>
                Use a different account
              </button>
            </form>
          ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              mut.mutate();
            }}
          >
            <div className="login-card-brand">
              <BrandMark size={28} />
              <span>Earendil CRM</span>
            </div>
            <div>
              <h2>Sign in</h2>
              <p className="muted" style={{ marginTop: 6 }}>
                Use your Earendil work email and password.
              </p>
            </div>

            {err && (
              <div className="error-box">
                <span className="small">{err}</span>
              </div>
            )}

            <div className="field">
              <label htmlFor="login-email">Work email</label>
              <input
                id="login-email"
                className="input"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@earendil.local"
              />
            </div>

            <div className="field">
              <label htmlFor="login-pw">Password</label>
              <input
                id="login-pw"
                className="input"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button type="submit" className="btn primary" style={{ height: 40, fontSize: 14 }} disabled={mut.isPending}>
              {mut.isPending ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
          )}
          {demo && (
            <div className="demo-box">
              <div className="demo-box-title">Demo accounts</div>
              <p className="small muted">All accounts use the password <span className="mono">{demo.password}</span>. Select one to fill the form.</p>
              <div className="demo-accounts">
                {demo.accounts?.map((a) => (
                  <button
                    key={a.email}
                    type="button"
                    className="demo-account"
                    onClick={() => {
                      setEmail(a.email);
                      setPassword(demo.password || '');
                      setErr('');
                    }}
                  >
                    <span>{a.role}</span>
                    <span className="small muted">{a.email}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="login-card-foot">
            <LockKeyhole size={14} strokeWidth={1.5} />
            <span>Authorised Earendil staff only. Access to client portal logins is logged.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
