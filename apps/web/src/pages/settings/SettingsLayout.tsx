import { NavLink, Outlet } from 'react-router';
import { cx } from '../../components/ui';
import { useCan } from '../../lib/auth';

const link = ({ isActive }: { isActive: boolean }) =>
  cx('block rounded-lg px-3 py-2 text-sm', isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-600 hover:bg-slate-100');

export default function SettingsLayout() {
  const can = useCan();
  const sections: { title: string; items: { to: string; label: string; show: boolean }[] }[] = [
    { title: 'My account', items: [{ to: 'profile', label: 'Profile & password', show: true }] },
    {
      title: 'Organisation & access',
      items: [
        { to: 'organisation', label: 'Organisation details', show: true },
        { to: 'plan', label: 'Plan & usage', show: true },
        { to: 'users', label: 'Users', show: can('users.view', 'users.manage') },
        { to: 'teams', label: 'Teams', show: true },
        { to: 'regions', label: 'Regions', show: true },
        { to: 'roles', label: 'Roles & permissions', show: can('roles.manage') },
        { to: 'numbering', label: 'Document numbering', show: can('company.manage') },
        { to: 'activity', label: 'Activity log', show: can('audit.view') },
      ],
    },
  ];
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-8 md:flex-row">
      <aside className="md:w-56 md:shrink-0">
        <h1 className="mb-4 text-2xl font-semibold text-slate-900">Settings</h1>
        {sections.map((s) => (
          <div key={s.title} className="mb-5">
            <div className="mb-1 px-3 text-xs font-semibold uppercase tracking-wider text-slate-400">{s.title}</div>
            {s.items.filter((i) => i.show).map((i) => <NavLink key={i.to} to={i.to} className={link}>{i.label}</NavLink>)}
          </div>
        ))}
      </aside>
      <div className="min-w-0 flex-1"><Outlet /></div>
    </div>
  );
}
