import { useQuery } from '@tanstack/react-query';
import { PageHeader, Spinner, Table, fmtDate } from '../../components/ui';
import { get } from '../../lib/api';

type Log = { id: string; action: string; entity: string; entityId: string | null; userName: string; createdAt: string };

const words: Record<string, string> = {
  'company.create': 'Company created',
  'company.update': 'Organisation details changed',
  'user.create': 'User added',
  'user.update': 'User edited',
  'user.deactivated': 'User deactivated',
  'user.active': 'User reactivated',
  'user.reset_password': 'Password reset',
  'role.create': 'Role created',
  'role.update': 'Role changed',
  'role.delete': 'Role deleted',
  'team.create': 'Team created',
  'team.update': 'Team changed',
  'team.delete': 'Team deleted',
  'region.create': 'Region created',
  'region.update': 'Region changed',
  'region.delete': 'Region deleted',
};

export default function AuditPage() {
  const { data, isLoading } = useQuery({ queryKey: ['audit'], queryFn: () => get<Log[]>('/company/audit') });
  if (isLoading) return <Spinner />;
  return (
    <div>
      <PageHeader title="Activity log" subtitle="The last 200 changes made in your organisation." />
      <Table head={['When', 'Who', 'What']} empty={!data?.length}>
        {data!.map((l) => (
          <tr key={l.id}>
            <td className="whitespace-nowrap px-4 py-3 text-slate-600">{fmtDate(l.createdAt)}</td>
            <td className="px-4 py-3">{l.userName}</td>
            <td className="px-4 py-3">{words[l.action] ?? l.action}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
