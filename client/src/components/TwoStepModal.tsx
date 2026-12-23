import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Modal } from './ui';

/** Set up, review or turn off two-step sign-in. `forced` = the firm requires it and the user has not set it up. */
export function TwoStepModal({ open, onClose, forced }: { open: boolean; onClose: () => void; forced?: boolean }) {
  const { refreshAuth, logout } = useAuth();
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'view' | 'disable' | 'regen'>('view');

  const st = useQuery({
    queryKey: ['auth', 'mfa'],
    queryFn: () => api<{ enabled: boolean; recovery_left: number; required: boolean }>('/auth/mfa'),
    enabled: open,
  });

  useEffect(() => {
    if (!open) {
      setSetup(null); setCode(''); setCodes(null); setPassword(''); setMode('view');
    }
  }, [open]);

  const start = useMutation({
    mutationFn: () => api<{ secret: string; qr: string }>('/auth/mfa/setup', { method: 'POST', body: {} }),
    onSuccess: setSetup,
    onError: (e: Error) => toast.error(e.message),
  });
  const enable = useMutation({
    mutationFn: () => api<{ recovery_codes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code } }),
    onSuccess: (r) => {
      setCodes(r.recovery_codes);
      setSetup(null);
      qc.invalidateQueries({ queryKey: ['auth', 'mfa'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const disable = useMutation({
    mutationFn: () => api('/auth/mfa/disable', { method: 'POST', body: { password } }),
    onSuccess: async () => {
      toast.success('Two-step sign-in turned off');
      await refreshAuth();
      qc.invalidateQueries({ queryKey: ['auth', 'mfa'] });
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const regen = useMutation({
    mutationFn: () => api<{ recovery_codes: string[] }>('/auth/mfa/recovery-codes', { method: 'POST', body: { password } }),
    onSuccess: (r) => { setCodes(r.recovery_codes); setPassword(''); setMode('view'); qc.invalidateQueries({ queryKey: ['auth', 'mfa'] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const finish = async () => {
    await refreshAuth();
    onClose();
  };
  const enabled = st.data?.enabled;

  let body: React.ReactNode;
  let footer: React.ReactNode;
  if (codes) {
    body = (
      <div className="stack-sm">
        <div className="callout">
          <b>Save these recovery codes now.</b> Each one signs you in once if you lose your phone. They will not be shown again.
        </div>
        <div className="grid g2 mono" style={{ fontSize: 15, gap: 8 }}>
          {codes.map((c) => <div key={c}>{c}</div>)}
        </div>
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn" onClick={() => { navigator.clipboard?.writeText(codes.join('\n')); toast.success('Copied'); }}>Copy codes</button>
        <button type="button" className="btn primary" onClick={finish}>I have saved them</button>
      </>
    );
  } else if (setup) {
    body = (
      <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) enable.mutate(); }}>
        <p className="small">
          1. Open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password) and scan this code.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qr)}`} width={192} height={192} alt="QR code for your authenticator app" style={{ background: '#fff', padding: 4 }} />
        </div>
        <p className="small muted" style={{ textAlign: 'center' }}>
          Can't scan? Enter this key: <span className="mono" style={{ color: 'var(--text)' }}>{setup.secret}</span>
        </p>
        <div className="field">
          <label className="req">2. Enter the 6-digit code from the app</label>
          <input className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus style={{ fontSize: 18, letterSpacing: '0.2em' }} />
        </div>
      </form>
    );
    footer = (
      <>
        <button type="button" className="btn" onClick={() => setSetup(null)}>Back</button>
        <button type="button" className="btn primary" disabled={code.length !== 6 || enable.isPending} onClick={() => enable.mutate()}>Turn on</button>
      </>
    );
  } else if (enabled && mode !== 'view') {
    body = (
      <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); (mode === 'disable' ? disable : regen).mutate(); }}>
        <p className="small">{mode === 'disable' ? 'Enter your password to turn off two-step sign-in.' : 'Enter your password to replace your recovery codes. The old codes stop working.'}</p>
        <div className="field">
          <label className="req">Password</label>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </div>
        {mode === 'disable' && st.data?.required && <div className="callout small">Your firm requires two-step sign-in, so you will be asked to set it up again.</div>}
      </form>
    );
    footer = (
      <>
        <button type="button" className="btn" onClick={() => setMode('view')}>Back</button>
        <button type="button" className={`btn ${mode === 'disable' ? 'danger' : 'primary'}`} disabled={!password || disable.isPending || regen.isPending} onClick={() => (mode === 'disable' ? disable : regen).mutate()}>
          {mode === 'disable' ? 'Turn off' : 'New codes'}
        </button>
      </>
    );
  } else {
    body = (
      <div className="stack-sm">
        <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
          <ShieldCheck size={20} strokeWidth={1.5} style={{ color: enabled ? 'var(--good)' : 'var(--muted)', flexShrink: 0 }} />
          <div>
            <b>{enabled ? 'Two-step sign-in is on' : 'Two-step sign-in is off'}</b>
            <p className="small muted" style={{ marginTop: 4 }}>
              {enabled
                ? `After your password you enter a code from your phone. ${st.data?.recovery_left ?? 0} recovery codes left.`
                : 'Protect client portal logins and financial records: after your password, you also enter a 6-digit code from an app on your phone.'}
            </p>
          </div>
        </div>
        {forced && <div className="callout small">Your firm requires two-step sign-in. Set it up to continue.</div>}
      </div>
    );
    footer = enabled ? (
      <>
        <button type="button" className="btn danger" onClick={() => setMode('disable')}>Turn off</button>
        <div className="spacer" />
        <button type="button" className="btn" onClick={() => setMode('regen')}>New recovery codes</button>
        <button type="button" className="btn primary" onClick={onClose}>Done</button>
      </>
    ) : (
      <>
        {forced ? (
          <button type="button" className="btn" onClick={() => logout()}>Sign out</button>
        ) : (
          <button type="button" className="btn" onClick={onClose}>Not now</button>
        )}
        <button type="button" className="btn primary" disabled={start.isPending} onClick={() => start.mutate()}>Set up</button>
      </>
    );
  }

  return (
    <Modal open={open} onClose={() => { if (!forced || codes) onClose(); }} title="Two-step sign-in" footer={footer}>
      {body}
    </Modal>
  );
}
