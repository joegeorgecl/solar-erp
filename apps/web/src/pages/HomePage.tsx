import { Link } from 'react-router';
import { ArrowRight, Lock } from 'lucide-react';
import { MODULE_ICONS, moduleHome, useUsage } from '../components/AppLayout';
import { Card, PageHeader, Spinner, cx } from '../components/ui';
import { useMe } from '../lib/auth';

export default function HomePage() {
  const { data: me } = useMe();
  const { data: usage, isLoading } = useUsage();
  if (isLoading || !usage) return <Spinner />;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={`Welcome, ${me?.name.split(' ')[0]}`} subtitle="Pick a module to get started." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {usage.modules.map((m) => {
          const Icon = MODULE_ICONS[m.key];
          const body = (
            <Card className={cx('flex h-full items-start gap-4 p-5 transition', m.enabled ? 'hover:border-brand-300 hover:shadow-md' : 'opacity-60')}>
              <div className={cx('grid size-11 shrink-0 place-items-center rounded-lg', m.enabled ? 'bg-brand-50 text-brand-600' : 'bg-slate-100 text-slate-400')}>
                {Icon && <Icon className="size-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  {m.name}
                  {!m.enabled && <Lock className="size-3.5 text-slate-400" />}
                </div>
                <p className="mt-1 text-sm text-slate-500">{m.description}</p>
                <p className={cx('mt-3 inline-flex items-center gap-1 text-sm font-medium', m.enabled ? 'text-brand-600' : 'text-slate-500')}>
                  {m.enabled ? <>Open <ArrowRight className="size-4" /></> : 'Not on your plan'}
                </p>
              </div>
            </Card>
          );
          return m.enabled ? <Link key={m.key} to={moduleHome(m.key)}>{body}</Link> : <Link key={m.key} to="/settings/plan">{body}</Link>;
        })}
      </div>
    </div>
  );
}
