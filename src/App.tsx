import { useCallback, useEffect, useState } from 'react';
import { apiRequest, ApiError } from './api.ts';
import type { AuthStatus, DashboardPayload, NavSection } from './types.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { ToastProvider, useToast } from './components/Toast.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { VideosPage } from './pages/VideosPage.tsx';
import { PlaylistsPage } from './pages/PlaylistsPage.tsx';
import { LiveStreamsPage } from './pages/LiveStreamsPage.tsx';
import { SchedulerPage } from './pages/SchedulerPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { StoragePage } from './pages/StoragePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SystemHealthPage } from './pages/SystemHealthPage.tsx';

function AppShell() {
  const { notify } = useToast();
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);

  const checkAuth = useCallback(async () => {
    try {
      const status = await apiRequest<AuthStatus>('/api/auth/status');
      setAuthStatus(status);
    } catch {
      setAuthStatus({
        setupRequired: false,
        authenticated: false,
        adminEmail: 'admin@shashitech.com',
        email: null,
        lastLoginAt: null,
        envPasswordConfigured: false,
      });
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    setDashboardLoading(true);
    try {
      const data = await apiRequest<DashboardPayload>('/api/dashboard');
      setDashboard(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        void checkAuth();
      }
    } finally {
      setDashboardLoading(false);
    }
  }, [checkAuth]);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    void loadDashboard();
    const timer = setInterval(() => {
      void loadDashboard();
    }, 10000);
    return () => clearInterval(timer);
  }, [authStatus?.authenticated, loadDashboard]);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout error
    }
    setDashboard(null);
    void checkAuth();
  }

  async function handleStartStream(id: string) {
    try {
      await apiRequest(`/api/streams/${id}/start`, { method: 'POST' });
      notify('success', 'Livestream started on server.');
      void loadDashboard();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Unable to start livestream.');
    }
  }

  async function handleStopStream(id: string) {
    try {
      await apiRequest(`/api/streams/${id}/stop`, { method: 'POST' });
      notify('success', 'Livestream stopped.');
      void loadDashboard();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Unable to stop livestream.');
    }
  }

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#08090C] flex items-center justify-center">
        <div className="text-sm text-[#8C95A8] font-mono">Connecting to Shashi Tech server...</div>
      </div>
    );
  }

  if (!authStatus?.authenticated) {
    return (
      <AuthScreen
        authStatus={
          authStatus || {
            setupRequired: false,
            authenticated: false,
            adminEmail: 'admin@shashitech.com',
            email: null,
            lastLoginAt: null,
            envPasswordConfigured: false,
          }
        }
        onAuthenticated={() => {
          setActiveSection('overview');
          void checkAuth();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#08090C] text-[#F1F3F7] flex">
      <Sidebar
        active={activeSection}
        onSelect={setActiveSection}
        activeStreamsCount={dashboard?.counts.activeStreams || 0}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          active={activeSection}
          onOpenMobile={() => setMobileMenuOpen(true)}
          onRefresh={() => void loadDashboard()}
          onLogout={() => void handleLogout()}
          refreshing={dashboardLoading}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeSection === 'overview' && (
            <OverviewPage
              data={dashboard}
              loading={dashboardLoading}
              onNavigate={setActiveSection}
              onStartStream={(id) => void handleStartStream(id)}
              onStopStream={(id) => void handleStopStream(id)}
            />
          )}
          {activeSection === 'videos' && <VideosPage />}
          {activeSection === 'playlists' && <PlaylistsPage />}
          {activeSection === 'streams' && <LiveStreamsPage />}
          {activeSection === 'scheduler' && <SchedulerPage />}
          {activeSection === 'history' && <HistoryPage />}
          {activeSection === 'analytics' && <AnalyticsPage />}
          {activeSection === 'storage' && <StoragePage />}
          {activeSection === 'settings' && <SettingsPage />}
          {activeSection === 'health' && <SystemHealthPage />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
