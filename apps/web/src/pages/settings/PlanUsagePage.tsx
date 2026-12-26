import { CheckCircle2, Lock } from 'lucide-react';
import { useUsage } from '../../components/AppLayout';
import { Card, PageHeader, Progress, Spinner } from '../../components/ui';

export default function PlanUsagePage() {
  const { data, isLoading } = useUsage();
  if (isLoading || !data) return <Spinner />;
  return (
    <div className="space-y-6">
      <PageHeader title="Plan & usage" subtitle={`Your organisation is on the ${data.plan.name} plan. To upgrade, contact your Solar ERP account manager.`} />
      <div className="grid gap-4 sm:grid-cols-2">
        {data.items.map((i) => (
          <Card key={i.key} className="p-5">
            <div className="flex items-baseline justify-between">
              <span className="font-medium">{i.label}</span>
              <span className="text-sm text-slate-600"><b className="text-slate-900">{i.used.toLocaleString('en-IN')}</b> of {i.limit.toLocaleString('en-IN')}</span>
            </div>
            <div className="my-3"><Progress used={i.used} limit={i.limit} /></div>
            <p className="text-xs text-slate-500">{i.hint}</p>
          </Card>
        ))}
      </div>
      <Card className="p-5">
        <h2 className="mb-3 font-semibold">Modules</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {data.modules.map((m) => (
            <div key={m.key} className="flex items-center gap-2 text-sm">
              {m.enabled ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Lock className="size-4 text-slate-400" />}
              <span className={m.enabled ? '' : 'text-slate-400'}>{m.name}</span>
              {!m.enabled && <span className="text-xs text-slate-400">· upgrade to unlock</span>}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
