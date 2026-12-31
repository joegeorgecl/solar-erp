import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource-variable/inter';
import './index.css';
import { ToastProvider, Spinner } from './components/ui';
import { useMe } from './lib/auth';
import { token } from './lib/api';
import LoginPage from './pages/LoginPage';
import AppLayout from './components/AppLayout';
import PlatformLayout from './components/PlatformLayout';
import HomePage from './pages/HomePage';
import ModulePage from './pages/ModulePage';
import { DocsCasePage, DocsEscalationsPage, DocsPipelinePage, DocsQueuePage } from './pages/docs/DocsPages';
import { DocsSettingsPage } from './pages/docs/DocsSettings';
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
import OpsDashboardPage from './pages/ops/OpsDashboardPage';
import ProjectsPage from './pages/ops/ProjectsPage';
import ProjectDetailPage from './pages/ops/ProjectDetailPage';
import PlannerPage from './pages/ops/PlannerPage';
import PaymentsPage from './pages/ops/PaymentsPage';
import ClaimsPage from './pages/ops/ClaimsPage';
import OpsReportsPage from './pages/ops/OpsReportsPage';
import TeamPage from './pages/ops/TeamPage';
import OpsSettingsPage from './pages/ops/OpsSettingsPage';
import { WorkOrderDetailPage, WorkOrderPrintPage, WorkOrdersPage } from './pages/ops/WorkOrders';
import ItemsPage, { ItemDetailPage } from './pages/inv/ItemsPage';
import LedgerPage from './pages/inv/LedgerPage';
import DispatchPage from './pages/inv/DispatchPage';
import RoutesPage from './pages/inv/RoutesPage';
import { PoDetailPage, PoFormPage, PosPage, VendorsPage } from './pages/inv/PurchasePages';
import { DemandPage, InvDashboardPage, StockAwayPage } from './pages/inv/InvPages';
import { CostPage, InvReportsPage, InvSettingsPage } from './pages/inv/CostReportsSettings';
import { KitsPage } from './pages/inv/KitsPage';
import SerialsPage from './pages/inv/SerialsPage';
import { TicketsPage } from './pages/amc/TicketsPage';
import { TicketDetailPage } from './pages/amc/TicketDetailPage';
import { CompletedProjectsPage, ContractDetailPage, ContractsPage } from './pages/amc/ContractsPage';
import { AmcSettingsPage } from './pages/amc/AmcSettingsPage';
import FieldTeamPage from './pages/field/FieldTeamPage';
import AttendancePage from './pages/field/AttendancePage';
import CorrectionsPage from './pages/hr/CorrectionsPage';
import EmployeesPage from './pages/hr/EmployeesPage';
import NotificationsPage from './pages/NotificationsPage';
import MonitoringPage from './pages/sales/MonitoringPage';
import LeaderboardPage from './pages/sales/LeaderboardPage';
import TargetsPage from './pages/sales/TargetsPage';
import IncentivesPage from './pages/sales/IncentivesPage';
import CompaniesPage from './pages/platform/CompaniesPage';
import CompanyDetailPage from './pages/platform/CompanyDetailPage';
import PlansPage from './pages/platform/PlansPage';
import InboxPage from './pages/wa/InboxPage';
import { WaSettingsPage, WaTemplatesPage } from './pages/wa/WaSetupPages';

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
            <Route path="/print/work-orders/:id" element={<Gate area="user"><WorkOrderPrintPage /></Gate>} />

            <Route path="/" element={<Gate area="user"><AppLayout /></Gate>}>
              <Route index element={<HomePage />} />
              <Route path="m/:module" element={<ModulePage />} />
              <Route path="whatsapp" element={<InboxPage />} />
              <Route path="whatsapp/templates" element={<WaTemplatesPage />} />
              <Route path="whatsapp/settings" element={<WaSettingsPage />} />
              <Route path="docs" element={<DocsPipelinePage />} />
              <Route path="docs/cases/:id" element={<DocsCasePage />} />
              <Route path="docs/queue" element={<DocsQueuePage />} />
              <Route path="docs/escalations" element={<DocsEscalationsPage />} />
              <Route path="docs/settings" element={<DocsSettingsPage />} />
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
              <Route path="ops" element={<OpsDashboardPage />} />
              <Route path="inv" element={<InvDashboardPage />} />
              <Route path="inv/items" element={<ItemsPage />} />
              <Route path="inv/items/:id" element={<ItemDetailPage />} />
              <Route path="inv/kits" element={<KitsPage />} />
              <Route path="inv/serials" element={<SerialsPage />} />
              <Route path="inv/ledger" element={<LedgerPage />} />
              <Route path="inv/demand" element={<DemandPage />} />
              <Route path="inv/pos" element={<PosPage />} />
              <Route path="inv/pos/new" element={<PoFormPage />} />
              <Route path="inv/pos/:id" element={<PoDetailPage />} />
              <Route path="inv/pos/:id/edit" element={<PoFormPage />} />
              <Route path="inv/vendors" element={<VendorsPage />} />
              <Route path="inv/dispatch" element={<DispatchPage />} />
              <Route path="inv/routes" element={<RoutesPage />} />
              <Route path="inv/away" element={<StockAwayPage />} />
              <Route path="inv/cost" element={<CostPage />} />
              <Route path="inv/reports" element={<InvReportsPage />} />
              <Route path="inv/settings" element={<InvSettingsPage />} />
              <Route path="amc/tickets" element={<TicketsPage />} />
              <Route path="amc/tickets/:id" element={<TicketDetailPage />} />
              <Route path="amc/complaints" element={<TicketsPage key="complaints" complaints />} />
              <Route path="amc/contracts" element={<ContractsPage />} />
              <Route path="amc/contracts/:id" element={<ContractDetailPage />} />
              <Route path="amc/projects" element={<CompletedProjectsPage />} />
              <Route path="amc/settings" element={<AmcSettingsPage />} />
              <Route path="ops/projects" element={<ProjectsPage />} />
              <Route path="ops/projects/:id" element={<ProjectDetailPage />} />
              <Route path="ops/planner" element={<PlannerPage />} />
              <Route path="ops/payments" element={<PaymentsPage />} />
              <Route path="ops/claims" element={<ClaimsPage />} />
              <Route path="ops/reports" element={<OpsReportsPage />} />
              <Route path="ops/team" element={<TeamPage />} />
              <Route path="ops/settings" element={<OpsSettingsPage />} />
              <Route path="ops/work-orders" element={<WorkOrdersPage />} />
              <Route path="ops/work-orders/:id" element={<WorkOrderDetailPage />} />
              <Route path="sales/visits" element={<VisitsPage />} />
              <Route path="field/team" element={<FieldTeamPage />} />
              <Route path="sales/field" element={<Navigate to="/field/team" replace />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="sales/monitoring" element={<MonitoringPage />} />
              <Route path="sales/leaderboard" element={<LeaderboardPage />} />
              <Route path="sales/targets" element={<TargetsPage />} />
              <Route path="sales/incentives" element={<IncentivesPage />} />
              <Route path="attendance" element={<AttendancePage key="daily" tab="daily" />} />
              <Route path="attendance/report" element={<AttendancePage key="report" tab="report" />} />
              <Route path="attendance/settings" element={<AttendancePage key="settings" tab="settings" />} />
              <Route path="attendance/corrections" element={<CorrectionsPage />} />
              <Route path="hr/employees" element={<EmployeesPage />} />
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
