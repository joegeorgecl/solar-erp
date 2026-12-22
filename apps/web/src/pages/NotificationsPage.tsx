import { useNavigate } from 'react-router';
import { CheckCheck } from 'lucide-react';
import { NoteRow, useMarkRead, useNotes, type Note } from '../components/Notifications';
import { Button, Card, PageHeader, Spinner } from '../components/ui';

export default function NotificationsPage() {
  const { data, isLoading } = useNotes();
  const read = useMarkRead();
  const nav = useNavigate();
  const open = (n: Note) => {
    if (!n.readAt) read.mutate([n.id]);
    if (n.link) nav(n.link);
  };
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Notifications"
        subtitle="Work given to you and decisions on your requests"
        actions={!!data?.unread && <Button variant="secondary" onClick={() => read.mutate(undefined)}><CheckCheck className="size-4" /> Mark all read</Button>}
      />
      <Card className="divide-y divide-slate-100 overflow-hidden">
        {isLoading && <div className="p-8 text-center"><Spinner /></div>}
        {data?.items.map((n) => <NoteRow key={n.id} n={n} onOpen={open} />)}
        {data && !data.items.length && <div className="p-10 text-center text-sm text-slate-500">No notifications yet.</div>}
      </Card>
      {data && data.items.length >= 50 && <p className="mt-3 text-center text-xs text-slate-500">Showing the latest 50.</p>}
    </div>
  );
}
