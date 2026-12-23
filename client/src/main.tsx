import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import './styles.css';
import { AuthProvider, useAuth } from './lib/auth';
import { Shell } from './components/Shell';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { InsightsPage } from './pages/InsightsPage';
import { LeadsPage } from './pages/LeadsPage';
import { RegistrationsPage } from './pages/RegistrationsPage';
import { ClientsPage } from './pages/ClientsPage';
import { ClientProfilePage } from './pages/ClientProfilePage';
import { TasksPage } from './pages/TasksPage';
import { GstDashboardPage } from './pages/GstDashboardPage';
import { ComplianceDashboardPage } from './pages/ComplianceDashboardPage';
import { RemindersPage } from './pages/RemindersPage';
import { UsersPage } from './pages/UsersPage';
import { SettingsPage } from './pages/SettingsPage';
import { AuditPage } from './pages/AuditPage';
import { BillingPage } from './pages/BillingPage';
import { ReportsPage } from './pages/ReportsPage';
import { PortalApp } from './portal/PortalApp';
import { SystemPage } from './pages/SystemPage';
import { LoadingTable } from './components/ui';

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="page">
        <LoadingTable cols={4} rows={6} />
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/insights" element={<InsightsPage />} />
        <Route path="/my-tasks" element={<TasksPage mineOnly />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/leads" element={<LeadsPage />} />
        <Route path="/registrations" element={<RegistrationsPage />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/clients/:id" element={<ClientProfilePage />} />
        <Route path="/billing" element={<BillingPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/gst" element={<GstDashboardPage />} />
        <Route path="/compliance" element={<ComplianceDashboardPage />} />
        <Route path="/reminders" element={<RemindersPage />} />
        <Route
          path="/users"
          element={
            <AdminOnly>
              <UsersPage />
            </AdminOnly>
          }
        />
        <Route
          path="/settings"
          element={
            <AdminOnly>
              <SettingsPage />
            </AdminOnly>
          }
        />
        <Route
          path="/audit"
          element={
            <AdminOnly>
              <AuditPage />
            </AdminOnly>
          }
        />
        <Route
          path="/system"
          element={
            <AdminOnly>
              <SystemPage />
            </AdminOnly>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      {window.location.pathname.startsWith('/portal') ? (
        <>
          <PortalApp />
          <Toaster position="bottom-right" richColors closeButton />
        </>
      ) : (
        <BrowserRouter>
          <AuthProvider>
            <AppRoutes />
            <Toaster position="bottom-right" richColors closeButton />
          </AuthProvider>
        </BrowserRouter>
      )}
    </QueryClientProvider>
  </React.StrictMode>,
);
