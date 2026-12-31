import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle, Boxes, CheckSquare, ChevronDown, Briefcase, CalendarClock, ClipboardCheck, FileText, Home, LogOut, Map as MapIcon, MapPinned, Menu, MessageCircle, Settings, TrendingUp, UserCheck, Wrench, X,
} from 'lucide-react';
import { get } from '../lib/api';
import { useCan, useLogout, useMe } from '../lib/auth';
import type { Usage } from '../lib/types';
import { PING_EVERY_MS, sendPing, useToday } from '../lib/field';
import { CallLogPrompt } from './field';
import { NotificationBell } from './Notifications';
import { cx } from './ui';
import { useWaUnread } from '../lib/wa';

export const MODULE_ICONS: Record<string, typeof Home> = {
  sales: TrendingUp,
  operations: Briefcase,
  coordinator: CalendarClock,
  documentation: FileText,
  inventory: Boxes,
  amc: Wrench,
  whatsapp: MessageCircle,
  hr: UserCheck,
};

/** Where each module opens. Modules not built yet use the placeholder page. */
export const moduleHome = (key: string) =>
  key === 'sales' ? '/sales' : key === 'hr' ? '/attendance' : key === 'operations' ? '/ops' : key === 'coordinator' ? '/ops/planner' : key === 'inventory' ? '/inv' : key === 'documentation' ? '/docs' : key === 'amc' ? '/amc/tickets' : key === 'whatsapp' ? '/whatsapp' : `/m/${key}`;

const groupCls = 'px-3 pb-1 pt-5 text-xs font-semibold uppercase tracking-wider text-slate-500';

const subCls = ({ isActive }: { isActive: boolean }) =>
  cx('block rounded-md py-1.5 pl-10 pr-3 text-sm', isActive ? 'text-white' : 'text-slate-400 hover:text-white');

/** Approval requests waiting for this person, for the menu badge. Polls every minute. */
function usePendingApprovals() {
  const can = useCan();
  const { data } = useQuery({
    queryKey: ['approvals-count'],
    queryFn: () => get<{ pending: number }>('/sales/approvals/count'),
    enabled: can('quotes.approve', 'orders.approve'),
    refetchInterval: 60_000,
  });
  return data?.pending ?? 0;
}

export function useUsage() {
  return useQuery({ queryKey: ['usage'], queryFn: () => get<Usage>('/company/usage') });
}

/**
 * While the working day is on, send the phone's position every few minutes (only while the app is open:
 * browsers don't allow tracking in the background).
 */
function FieldTracker({ enabled }: { enabled: boolean }) {
  const { data } = useToday(enabled);
  const onDuty = !!data?.day && !data.day.outAt;
  useEffect(() => {
    if (!onDuty) return;
    const LAST = 'babu.lastPing';
    const tick = () => {
      const last = Number(localStorage.getItem(LAST) || 0);
      if (Date.now() - last < PING_EVERY_MS - 15_000) return;
      localStorage.setItem(LAST, String(Date.now()));
      sendPing();
    };
    tick();
    const t = setInterval(tick, 60_000);
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [onDuty]);
  return null;
}

const navCls = ({ isActive }: { isActive: boolean }) =>
  cx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition', isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white');

export default function AppLayout() {
  const { data: me } = useMe();
  const { data: usage } = useUsage();
  const logout = useLogout();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const can = useCan();
  const pending = usePendingApprovals();
  const waUnread = useWaUnread();
  // Sub-menus open for the module you are in; the arrow opens or closes one by hand until you move to another module.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const area = loc.pathname.split('/')[1];
  useEffect(() => setToggled({}), [area]);

  const enabled = usage?.modules.filter((m) => m.enabled) ?? [];
  const fieldOn = !!me?.modules?.some((m) => m === 'sales' || m === 'hr' || m === 'operations');
  const opsOn = !!me?.modules?.includes('operations');
  const coordOn = !!me?.modules?.includes('coordinator');
  const teamView = can('attendance.view_team', 'attendance.view_all');
  const hrOn = !!me?.modules?.includes('hr');
  const approver = can('attendance.approve');
  const nearlyFull = usage?.items.filter((i) => i.limit > 0 && i.used / i.limit >= 0.9) ?? [];

  const sidebar = (
    <div className="flex h-full flex-col bg-slate-900 px-3 py-4">
      <Link to="/" className="mb-6 flex items-center gap-3 px-2">
        <div className="grid size-9 place-items-center rounded-lg bg-brand-600 font-bold text-white">{me?.company?.name[0] ?? 'B'}</div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-white">{me?.company?.name}</div>
          <div className="text-xs text-slate-400">{usage?.plan.name} plan</div>
        </div>
      </Link>

      <nav className="flex-1 space-y-1 overflow-y-auto" onClick={(e) => (e.target as HTMLElement).closest('a') && setOpen(false)}>
        <NavLink to="/" end className={navCls}><Home className="size-4" /> Home</NavLink>
        {fieldOn && <NavLink to="/my-day" className={navCls}><MapPinned className="size-4" /> My day</NavLink>}
        <NavLink to="/tasks" className={navCls}><CheckSquare className="size-4" /> My tasks</NavLink>
        {fieldOn && (teamView || (approver && !hrOn)) && (
          <>
            <div className={groupCls}>Field & people</div>
            {teamView && <NavLink to="/field/team" className={navCls}><MapIcon className="size-4" /> Field team</NavLink>}
            {/* With HR on, attendance lives under the HR module instead. */}
            {!hrOn && <NavLink to={teamView ? '/attendance' : '/attendance/corrections'} className={navCls}><ClipboardCheck className="size-4" /> Attendance</NavLink>}
          </>
        )}
        <div className={groupCls}>Modules</div>
        {enabled.map((m) => {
          const Icon = MODULE_ICONS[m.key] ?? Home;
          const opsBoss = can('ops.reports', 'projects.manage');
          // Planning needs Operations to plan in, and the right to give out steps.
          if (m.key === 'coordinator' && (!opsOn || !can('projects.manage'))) return null;
          if (m.key === 'inventory' && !can('inventory.view', 'po.create', 'po.approve', 'po.receive', 'dispatch.manage', 'delivery.manage', 'items.manage', 'boq.manage')) return null;
          // After-sales lists need amc.view; tickets can still be raised from a project's Service tab without it.
          if (m.key === 'amc' && !can('amc.view', 'amc.manage')) return null;
          if (m.key === 'hr' && !can('attendance.view_team', 'attendance.view_all', 'attendance.approve', 'attendance.settings', 'employees.manage', 'users.view')) return null;
          const home = m.key === 'operations' && !opsBoss ? '/ops/projects'
            : m.key === 'amc' && !can('amc.view') ? '/amc/settings'
            : m.key === 'hr' && !teamView ? (approver ? '/attendance/corrections' : can('employees.manage', 'users.view') ? '/hr/employees' : '/attendance/settings')
            : m.key === 'inventory' && !can('inventory.view') ? (can('po.create', 'po.approve', 'po.receive') ? '/inv/pos' : can('dispatch.manage') ? '/inv/dispatch' : '/inv/items')
            : moduleHome(m.key);
          const here = m.key === 'operations' ? loc.pathname.startsWith('/ops')
            : m.key === 'documentation' ? loc.pathname.startsWith('/docs')
            : m.key === 'inventory' ? loc.pathname.startsWith('/inv')
            : m.key === 'hr' ? loc.pathname.startsWith('/attendance') || loc.pathname.startsWith('/hr')
            : m.key === 'amc' ? loc.pathname.startsWith('/amc')
            : m.key === 'sales' ? loc.pathname.startsWith('/sales')
            : m.key === 'whatsapp' ? loc.pathname.startsWith('/whatsapp')
            : null; // null: no sub-menu
          const subOpen = here !== null && (toggled[m.key] ?? here);
          return (
            <div key={m.key} className="relative">
              {here !== null && (
                <button type="button" onClick={() => setToggled({ ...toggled, [m.key]: !subOpen })} aria-expanded={subOpen} aria-label={`${subOpen ? 'Close' : 'Open'} ${m.name} menu`}
                  className="absolute right-1 top-1 z-10 rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white">
                  <ChevronDown className={cx('size-4 transition-transform', !subOpen && '-rotate-90')} />
                </button>
              )}
              <NavLink to={home} end={m.key !== 'sales' && m.key !== 'operations' && m.key !== 'inventory' && m.key !== 'amc' && m.key !== 'hr' && m.key !== 'documentation' && m.key !== 'whatsapp'} className={m.key === 'operations' ? () => navCls({ isActive: loc.pathname.startsWith('/ops') && !(coordOn && loc.pathname.startsWith('/ops/planner')) }) : navCls}><Icon className="size-4" /> {m.name}{m.key === 'whatsapp' && waUnread > 0 && !subOpen && <span className="ml-auto mr-6 rounded-full bg-emerald-500 px-1.5 text-[11px] font-semibold text-white">{waUnread}</span>}</NavLink>
              {m.key === 'operations' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  {opsBoss && <NavLink to="/ops" end className={subCls}>Dashboard</NavLink>}
                  <NavLink to="/ops/projects" className={subCls}>Projects</NavLink>
                  <NavLink to="/ops/work-orders" className={subCls}>Work orders</NavLink>
                  {coordOn && can('projects.manage') && <NavLink to="/ops/planner" className={subCls}>Planner</NavLink>}
                  {can('payments.log', 'payments.confirm') && <NavLink to="/ops/payments" className={subCls}>Customer payments</NavLink>}
                  <NavLink to="/ops/claims" className={subCls}>Claims & payouts</NavLink>
                  {can('ops.reports', 'projects.manage', 'staff.manage') && <NavLink to="/ops/team" className={subCls}>Team</NavLink>}
                  {can('ops.reports') && <NavLink to="/ops/reports" className={subCls}>Reports</NavLink>}
                  {can('ops.settings') && <NavLink to="/ops/settings" className={subCls}>Ops settings</NavLink>}
                </div>
              )}
              {m.key === 'documentation' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  <NavLink to="/docs" end className={subCls}>Cases</NavLink>
                  <NavLink to="/docs/queue" className={subCls}>My task queue</NavLink>
                  <NavLink to="/docs/escalations" className={subCls}>Escalations</NavLink>
                  <NavLink to="/docs/settings" className={subCls}>Documentation settings</NavLink>
                </div>
              )}
              {m.key === 'inventory' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  {can('inventory.view') && <NavLink to="/inv" end className={subCls}>Dashboard</NavLink>}
                  {can('inventory.view', 'boq.manage', 'po.create') && <NavLink to="/inv/items" className={subCls}>SKU master</NavLink>}
                  {can('inventory.view', 'boq.manage') && <NavLink to="/inv/kits" className={subCls}>Material kits</NavLink>}
                  {can('inventory.view', 'dispatch.manage') && <NavLink to="/inv/serials" className={subCls}>Serial numbers</NavLink>}
                  {can('inventory.view') && <NavLink to="/inv/ledger" className={subCls}>Stock ledger</NavLink>}
                  {can('inventory.view', 'po.create') && <NavLink to="/inv/demand" className={subCls}>Demand planning</NavLink>}
                  {can('inventory.view', 'po.create', 'po.approve', 'po.receive') && <NavLink to="/inv/pos" className={subCls}>Purchase orders</NavLink>}
                  {can('inventory.view', 'po.create', 'items.manage') && <NavLink to="/inv/vendors" className={subCls}>Vendors</NavLink>}
                  {can('inventory.view', 'dispatch.manage') && <NavLink to="/inv/dispatch" className={subCls}>Dispatch</NavLink>}
                  {can('inventory.view', 'dispatch.manage', 'delivery.manage') && <NavLink to="/inv/routes" className={subCls}>Delivery routes</NavLink>}
                  {can('inventory.view') && <NavLink to="/inv/away" className={subCls}>Stock away</NavLink>}
                  {can('inventory.view') && <NavLink to="/inv/cost" className={subCls}>Project cost</NavLink>}
                  {can('inventory.view') && <NavLink to="/inv/reports" className={subCls}>Reports</NavLink>}
                  {can('inventory.settings') && <NavLink to="/inv/settings" className={subCls}>Inventory settings</NavLink>}
                </div>
              )}
              {m.key === 'hr' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  {teamView && <NavLink to="/attendance" end className={subCls}>Daily attendance</NavLink>}
                  {teamView && <NavLink to="/attendance/report" className={subCls}>Attendance report</NavLink>}
                  {approver && <NavLink to="/attendance/corrections" className={subCls}>Corrections</NavLink>}
                  {can('employees.manage', 'users.view') && <NavLink to="/hr/employees" className={subCls}>Employees</NavLink>}
                  <NavLink to="/attendance/settings" className={subCls}>HR settings</NavLink>
                </div>
              )}
              {m.key === 'amc' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  {can('amc.view') && <NavLink to="/amc/tickets" className={subCls}>Ticket centre</NavLink>}
                  {can('amc.view') && <NavLink to="/amc/complaints" className={subCls}>Complaints centre</NavLink>}
                  {can('amc.view') && <NavLink to="/amc/contracts" className={subCls}>AMC contracts</NavLink>}
                  {can('amc.view') && <NavLink to="/amc/projects" className={subCls}>Completed projects</NavLink>}
                  {can('amc.manage') && <NavLink to="/amc/settings" className={subCls}>AMC settings</NavLink>}
                </div>
              )}
              {m.key === 'whatsapp' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  <NavLink to="/whatsapp" end className={subCls}>Inbox{waUnread > 0 && <span className="ml-2 rounded-full bg-emerald-500 px-1.5 text-[11px] font-semibold text-white">{waUnread}</span>}</NavLink>
                  <NavLink to="/whatsapp/templates" className={subCls}>Templates</NavLink>
                  {can('whatsapp.settings') && <NavLink to="/whatsapp/settings" className={subCls}>WhatsApp settings</NavLink>}
                </div>
              )}
              {m.key === 'sales' && subOpen && (
                <div className="mt-1 space-y-0.5">
                  <NavLink to="/sales" end className={subCls}>Dashboard</NavLink>
                  <NavLink to="/sales/monitoring" className={subCls}>Monitoring</NavLink>
                  <NavLink to="/sales/leads" className={subCls}>Leads</NavLink>
                  <NavLink to="/sales/visits" className={subCls}>Visits</NavLink>
                  <NavLink to="/sales/quotes" className={subCls}>Quotes</NavLink>
                  {can('quotes.create', 'quotes.approve', 'orders.approve', 'leads.edit') && <NavLink to="/sales/approvals" className={subCls}>Approvals{pending > 0 && <span className="ml-2 rounded-full bg-amber-400 px-1.5 text-[11px] font-semibold text-slate-900">{pending}</span>}</NavLink>}
                  <NavLink to="/sales/leaderboard" className={subCls}>Leaderboard</NavLink>
                  <NavLink to="/sales/targets" className={subCls}>Targets</NavLink>
                  <NavLink to="/sales/incentives" className={subCls}>Incentives</NavLink>
                  <NavLink to="/sales/products" className={subCls}>Price book</NavLink>
                  {can('leads.import') && <NavLink to="/sales/import" className={subCls}>Import</NavLink>}
                  {can('sales.settings') && <NavLink to="/sales/settings" className={subCls}>Sales settings</NavLink>}
                </div>
              )}
            </div>
          );
        })}
        <div className="pt-5" />
        <NavLink to="/settings" className={navCls}><Settings className="size-4" /> Settings</NavLink>
      </nav>

      <div className="mt-4 flex items-center gap-3 border-t border-white/10 px-2 pt-4">
        <div className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-700 text-xs font-semibold text-white">
          {me?.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm text-white">{me?.name}</div>
          <div className="truncate text-xs text-slate-400">{me?.email}</div>
        </div>
        <button onClick={logout} title="Log out" className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"><LogOut className="size-4" /></button>
      </div>
    </div>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <aside className="relative h-full w-64">{sidebar}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 lg:px-8">
          <button onClick={() => setOpen(true)} aria-label="Menu" className="rounded p-1 hover:bg-slate-100 lg:hidden">{open ? <X /> : <Menu />}</button>
          <span className="font-semibold lg:hidden">{me?.company?.name}</span>
          <div className="ml-auto"><NotificationBell /></div>
        </header>

        {nearlyFull.length > 0 && !loc.pathname.startsWith('/settings/plan') && (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-sm text-amber-900">
            <AlertTriangle className="size-4" />
            Your {usage?.plan.name} plan is nearly used up.{' '}
            {nearlyFull.map((i) => `${i.label}: ${i.used} of ${i.limit}`).join(' · ')}
            <Link to="/settings/plan" className="ml-auto font-medium underline">View plan & usage</Link>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
        <FieldTracker enabled={fieldOn} />
        <CallLogPrompt />
      </div>
    </div>
  );
}
