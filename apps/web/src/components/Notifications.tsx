import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { get, post } from '../lib/api';
import { cx } from './ui';

export interface Note {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

/** "5 min ago", "3 h ago", "2 Dec". */
export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function useNotes() {
  return useQuery({ queryKey: ['notifications'], queryFn: () => get<{ items: Note[]; unread: number }>('/notifications'), refetchInterval: 60_000 });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => post('/notifications/read', { ids }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function NoteRow({ n, onOpen }: { n: Note; onOpen: (n: Note) => void }) {
  return (
    <button onClick={() => onOpen(n)} className={cx('flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50', !n.readAt && 'bg-brand-50/40')}>
      <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-600')} />
      <span className="min-w-0 flex-1">
        <span className={cx('block text-sm', !n.readAt ? 'font-medium text-slate-900' : 'text-slate-700')}>{n.title}</span>
        {n.body && <span className="block truncate text-xs text-slate-500">{n.body}</span>}
        <span className="block text-xs text-slate-400">{ago(n.createdAt)}</span>
      </span>
    </button>
  );
}

/** The bell in the top bar: unread count and the latest notifications. */
export function NotificationBell() {
  const { data } = useNotes();
  const read = useMarkRead();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const openNote = (n: Note) => {
    if (!n.readAt) read.mutate([n.id]);
    setOpen(false);
    if (n.link) nav(n.link);
  };
  const unread = data?.unread ?? 0;

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700">
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <span className="text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button onClick={() => read.mutate(undefined)} className="flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {data?.items.slice(0, 8).map((n) => <NoteRow key={n.id} n={n} onOpen={openNote} />)}
            {!data?.items.length && <div className="px-4 py-8 text-center text-sm text-slate-500">You're all caught up.</div>}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block border-t border-slate-200 px-4 py-2.5 text-center text-sm font-medium text-brand-700 hover:bg-slate-50">
            See all
          </Link>
        </div>
      )}
    </div>
  );
}
