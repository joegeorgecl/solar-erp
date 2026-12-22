import { Navigate, useParams } from 'react-router';
import { Hammer } from 'lucide-react';
import { MODULE_ICONS, useUsage } from '../components/AppLayout';
import { Card, PageHeader, Spinner } from '../components/ui';

/** Placeholder until each module is built (Sales comes in Phase 2). */
export default function ModulePage() {
  const { module } = useParams();
  const { data: usage, isLoading } = useUsage();
  if (isLoading || !usage) return <Spinner />;
  const m = usage.modules.find((x) => x.key === module);
  if (!m || !m.enabled) return <Navigate to="/" replace />;
  if (m.key === 'sales') return <Navigate to="/sales" replace />;
  const Icon = MODULE_ICONS[m.key] ?? Hammer;
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={m.name} subtitle={m.description} />
      <Card className="flex flex-col items-center p-12 text-center">
        <div className="grid size-14 place-items-center rounded-full bg-brand-50 text-brand-600"><Icon className="size-6" /></div>
        <h2 className="mt-4 text-lg font-semibold">Coming soon</h2>
        <p className="mt-1 max-w-md text-sm text-slate-500">This module is switched on for your company and is being built. Its screens will appear here.</p>
      </Card>
    </div>
  );
}
