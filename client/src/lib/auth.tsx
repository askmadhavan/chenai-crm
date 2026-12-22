import React, { createContext, useCallback, useContext, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { MetaData, PermissionKey, SessionUser } from './types';

interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  meta: MetaData | undefined;
  isAdmin: boolean;
  can: (perm: PermissionKey) => boolean;
  refreshAuth: () => Promise<void>;
  refreshMeta: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();

  useEffect(() => {
    // Enterprise light-only theme
    document.documentElement.removeAttribute('data-theme');
    localStorage.removeItem('crm_theme');
  }, []);

  const authQ = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => api<{ user: SessionUser | null }>('/auth/me'),
    staleTime: 60_000,
    retry: false,
  });

  const user = authQ.data?.user ?? null;

  const metaQ = useQuery({
    queryKey: ['meta'],
    queryFn: () => api<MetaData>('/meta'),
    enabled: !!user,
    staleTime: 60_000,
  });

  const isAdmin = user?.role === 'admin';
  const can = useCallback(
    (perm: PermissionKey) => {
      if (!user) return false;
      if (user.role === 'admin') return true;
      return user.permissions.includes(perm);
    },
    [user],
  );

  const refreshAuth = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['auth', 'me'] });
  }, [qc]);

  const refreshMeta = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['meta'] });
  }, [qc]);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST', body: {} });
    qc.clear();
    await qc.invalidateQueries({ queryKey: ['auth', 'me'] });
  }, [qc]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading: authQ.isLoading,
        meta: metaQ.data,
        isAdmin,
        can,
        refreshAuth,
        refreshMeta,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
