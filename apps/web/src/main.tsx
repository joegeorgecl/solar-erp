import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { ToastProvider, Spinner } from './components/ui';
import { useMe } from './lib/auth';
import { token } from './lib/api';
import LoginPage from './pages/LoginPage';
import AppLayout from './components/AppLayout';
import PlatformLayout from './components/PlatformLayout';
import HomePage from './pages/HomePage';
import ModulePage from './pages/ModulePage';
import SettingsLayout from './pages/settings/SettingsLayout';
import ProfilePage from './pages/settings/ProfilePage';
import OrganisationPage from './pages/settings/OrganisationPage';
import PlanUsagePage from './pages/settings/PlanUsagePage';
import UsersPage from './pages/settings/UsersPage';
import RolesPage from './pages/settings/RolesPage';
import TeamsPage from './pages/settings/TeamsPage';
import RegionsPage from './pages/settings/RegionsPage';
import AuditPage from './pages/settings/AuditPage';
import LeadsPage from './pages/sales/LeadsPage';
import LeadDetailPage from './pages/sales/LeadDetailPage';
import SalesDashboardPage from './pages/sales/SalesDashboardPage';
import ImportPage from './pages/sales/ImportPage';
import SalesSettingsPage from './pages/sales/SalesSettingsPage';
import TasksPage from './pages/TasksPage';
import QuotesPage from './pages/sales/QuotesPage';
import QuoteEditorPage from './pages/sales/QuoteEditorPage';
import QuoteDetailPage from './pages/sales/QuoteDetailPage';
import QuotePrintPage from './pages/sales/QuotePrintPage';
import ApprovalsPage from './pages/sales/ApprovalsPage';
import ProductsPage from './pages/sales/ProductsPage';
import NumberingPage from './pages/settings/NumberingPage';
import VisitsPage from './pages/sales/VisitsPage';
import MyDayPage from './pages/field/MyDayPage';
import FieldTeamPage from './pages/field/FieldTeamPage';
import AttendancePage from './pages/field/AttendancePage';
import NotificationsPage from './pages/NotificationsPage';
import MonitoringPage from './pages/sales/MonitoringPage';
import LeaderboardPage from './pages/sales/LeaderboardPage';
import TargetsPage from './pages/sales/TargetsPage';
import IncentivesPage from './pages/sales/IncentivesPage';
import CompaniesPage from './pages/platform/CompaniesPage';
import CompanyDetailPage from './pages/platform/CompanyDetailPage';
import PlansPage from './pages/platform/PlansPage';

const qc = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

/** Sends people to the right place: login, the platform panel, or their company's app. */
function Gate({ area, children }: { area: 'user' | 'platform'; children: React.ReactNode }) {
  const { data, isLoading } = useMe();
  if (!token.get()) return <Navigate to="/login" replace />;
  if (isLoading || !data) return <Spinner />;
  if (data.kind !== area) return <Navigate to={data.kind === 'platform' ? '/platform' : '/'} replace />;
  return <>{children}</>;
}

// Installable on phones ("Add to Home screen"). The service worker only enables install; it caches nothing.
if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />

            <Route path="/platform" element={<Gate area="platform"><PlatformLayout /></Gate>}>
              <Route index element={<CompaniesPage />} />
              <Route path="companies/:id" element={<CompanyDetailPage />} />
              <Route path="plans" element={<PlansPage />} />
              <Route path="account" element={<div className="max-w-xl"><ProfilePage /></div>} />
            </Route>

            {/* Printable pages: no menu, just the document. */}
            <Route path="/print/quotes/:id" element={<Gate area="user"><QuotePrintPage /></Gate>} />

            <Route path="/" element={<Gate area="user"><AppLayout /></Gate>}>
              <Route index element={<HomePage />} />
              <Route path="m/:module" element={<ModulePage />} />
              <Route path="sales" element={<SalesDashboardPage />} />
              <Route path="sales/leads" element={<LeadsPage />} />
              <Route path="sales/leads/:id" element={<LeadDetailPage />} />
              <Route path="sales/import" element={<ImportPage />} />
              <Route path="sales/settings" element={<SalesSettingsPage />} />
              <Route path="sales/quotes" element={<QuotesPage />} />
              <Route path="sales/quotes/new" element={<QuoteEditorPage />} />
              <Route path="sales/quotes/:id" element={<QuoteDetailPage />} />
              <Route path="sales/quotes/:id/edit" element={<QuoteEditorPage />} />
              <Route path="sales/approvals" element={<ApprovalsPage />} />
              <Route path="sales/products" element={<ProductsPage />} />
              <Route path="tasks" element={<TasksPage />} />
              <Route path="my-day" element={<MyDayPage />} />
              <Route path="sales/visits" element={<VisitsPage />} />
              <Route path="field/team" element={<FieldTeamPage />} />
              <Route path="sales/field" element={<Navigate to="/field/team" replace />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="sales/monitoring" element={<MonitoringPage />} />
              <Route path="sales/leaderboard" element={<LeaderboardPage />} />
              <Route path="sales/targets" element={<TargetsPage />} />
              <Route path="sales/incentives" element={<IncentivesPage />} />
              <Route path="attendance" element={<AttendancePage />} />
              <Route path="settings" element={<SettingsLayout />}>
                <Route index element={<Navigate to="profile" replace />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="organisation" element={<OrganisationPage />} />
                <Route path="plan" element={<PlanUsagePage />} />
                <Route path="users" element={<UsersPage />} />
                <Route path="roles" element={<RolesPage />} />
                <Route path="numbering" element={<NumberingPage />} />
                <Route path="teams" element={<TeamsPage />} />
                <Route path="regions" element={<RegionsPage />} />
                <Route path="activity" element={<AuditPage />} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
