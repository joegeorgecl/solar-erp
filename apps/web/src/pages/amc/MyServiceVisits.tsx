import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Phone, Wrench } from 'lucide-react';
import { Badge, Card, cx } from '../../components/ui';
import { get } from '../../lib/api';
import { PRIORITY, TICKET_STATUS, type Priority, type TicketStatus } from '../../lib/amc';
import { shortDate } from '../../lib/ops';

interface Mine {
  id: string; code: string; summary: string; status: TicketStatus; priority: Priority; isComplaint: boolean; scheduledFor: string | null; dueDate: string | null; bucket: 'today' | 'overdue' | 'later';
  project: { code: string; name: string; city: string | null; phone: string };
}

/** Service visits given to me, in My day: today's and overdue ones first. */
export default function MyServiceVisits() {
  const { data } = useQuery({ queryKey: ['amc-mine'], queryFn: () => get<{ items: Mine[] }>('/amc/tickets/mine') });
  if (!data?.items.length) return null;
  const groups: [Mine['bucket'], string][] = [['today', 'Service visits today'], ['overdue', 'Overdue service visits'], ['later', 'Service visits coming up']];
  return (
    <>
      {groups.map(([b, title]) => {
        const rows = data.items.filter((t) => t.bucket === b);
        if (!rows.length) return null;
        return (
          <div key={b} className="space-y-3">
            <h2 className={cx('flex items-center gap-2 font-semibold', b === 'overdue' && 'text-red-700')}>{b === 'overdue' ? <AlertTriangle className="size-4" /> : <Wrench className="size-4" />}{title}</h2>
            {rows.map((t) => (
              <Card key={t.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <Link to={`/amc/tickets/${t.id}`} className="min-w-0 hover:text-brand-700">
                    <p className="font-medium">{t.code} · {t.summary}</p>
                    <p className="text-sm text-slate-600">{t.project.name} · {t.project.code}{t.project.city && ` · ${t.project.city}`}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <Badge color={TICKET_STATUS[t.status].color}>{TICKET_STATUS[t.status].label}</Badge>
                      {t.priority !== 'MEDIUM' && t.priority !== 'LOW' && <Badge color={PRIORITY[t.priority].color}>{PRIORITY[t.priority].label}</Badge>}
                      {t.isComplaint && <Badge color="amber">Complaint</Badge>}
                      {(t.scheduledFor ?? t.dueDate) && <span>{t.scheduledFor ? 'visit' : 'due'} {shortDate(t.scheduledFor ?? t.dueDate)}</span>}
                    </p>
                  </Link>
                  <a href={`tel:${t.project.phone}`} aria-label="Call customer" className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100"><Phone className="size-4" /></a>
                </div>
              </Card>
            ))}
          </div>
        );
      })}
    </>
  );
}
