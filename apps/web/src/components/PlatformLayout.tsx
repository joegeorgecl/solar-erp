import { NavLink, Outlet } from 'react-router';
import { Building2, KeyRound, Layers, LogOut } from 'lucide-react';
import { useLogout, useMe } from '../lib/auth';
import { cx } from './ui';

const tab = ({ isActive }: { isActive: boolean }) =>
  cx('flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium', isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100');

/** The software owner's panel: manage client companies and plans. */
export default function PlatformLayout() {
  const { data: me } = useMe();
  const logout = useLogout();
  return (
    <div className="min-h-full">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg bg-slate-900 font-bold text-white">S</div>
            <div>
              <div className="text-sm font-semibold">Solar ERP</div>
              <div className="text-xs text-slate-500">Platform admin</div>
            </div>
          </div>
          <nav className="flex gap-1">
            <NavLink to="/platform" end className={tab}><Building2 className="size-4" /> Companies</NavLink>
            <NavLink to="/platform/plans" className={tab}><Layers className="size-4" /> Plans</NavLink>
            <NavLink to="/platform/account" className={tab}><KeyRound className="size-4" /> My account</NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-slate-600">
            {me?.name}
            <button onClick={logout} title="Log out" className="rounded p-1.5 hover:bg-slate-100"><LogOut className="size-4" /></button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-6 lg:p-8">
        <Outlet />
      </main>
    </div>
  );
}
