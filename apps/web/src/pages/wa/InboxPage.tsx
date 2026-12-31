import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, Bot, Check, CheckCheck, Clock, FlaskConical, Link2, MessageCirclePlus, Search, Send, UserPlus, FileText } from 'lucide-react';
import { Button, ErrorText, Field, Input, Modal, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import { stageColor, useSalesMeta } from '../../lib/sales';
import { showPhone, TEMPLATE_STATUS, VALUE_LABELS, type WaConversation, type WaMessage, type WaTemplate, type WaThread } from '../../lib/wa';

type Inbox = { items: WaConversation[]; unread: number; live: boolean; displayPhone: string | null; canViewAll: boolean };

const FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'mine', label: 'Mine' },
  { key: 'unread', label: 'Unread' },
  { key: 'unassigned', label: 'Unassigned', viewAll: true },
  { key: 'closed', label: 'Closed' },
];

const AUTO_LABEL: Record<string, string> = {
  visit_scheduled: 'visit booked',
  visit_rescheduled: 'visit moved',
  quote_sent: 'quote sent',
  payment_confirmed: 'payment confirmed',
};

const timeOf = (d: string) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
function whenShort(d: string) {
  const t = new Date(d);
  const today = new Date();
  if (t.toDateString() === today.toDateString()) return timeOf(d);
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (t.toDateString() === y.toDateString()) return 'Yesterday';
  return t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
function dayLabel(d: string) {
  const t = new Date(d);
  const today = new Date();
  if (t.toDateString() === today.toDateString()) return 'Today';
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (t.toDateString() === y.toDateString()) return 'Yesterday';
  return t.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
const initials = (s: string) => s.replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '#';

export default function InboxPage() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('c');
  const [filter, setFilter] = useState('open');
  const [q, setQ] = useState('');
  const [newChat, setNewChat] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();

  const inbox = useQuery({
    queryKey: ['wa-inbox', filter, q],
    queryFn: () => get<Inbox>(`/whatsapp/conversations?filter=${filter}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`),
    refetchInterval: 10_000,
  });

  // Opened from a lead: ?phone=…&name=…&lead=… starts (or finds) the chat.
  const starting = useRef(false);
  useEffect(() => {
    const phone = params.get('phone');
    if (!phone || starting.current) return;
    starting.current = true;
    post<WaConversation>('/whatsapp/conversations', { phone, name: params.get('name') || undefined, leadId: params.get('lead') || undefined })
      .then((c) => { setParams({ c: c.id }, { replace: true }); qc.invalidateQueries({ queryKey: ['wa-inbox'] }); })
      .catch((e) => toast('err', e.message))
      .finally(() => { starting.current = false; });
  }, [params, setParams, qc, toast]);

  const open = (id: string) => setParams({ c: id });
  const d = inbox.data;

  return (
    <div className="-m-4 flex h-[calc(100%+2rem)] flex-col sm:-m-6 sm:h-[calc(100%+3rem)] lg:-m-8 lg:h-[calc(100%+4rem)]">
      {d && !d.live && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <FlaskConical className="size-4 shrink-0" />
          <span><b>Test mode.</b> Messages are saved here but not sent to customers until your WhatsApp Business number is connected.</span>
          {can('whatsapp.settings') && (
            <span className="flex gap-3">
              <button onClick={() => setSimulating(true)} className="font-medium underline underline-offset-2">Pretend a customer wrote in</button>
              <Link to="/whatsapp/settings" className="font-medium underline underline-offset-2">Connect WhatsApp</Link>
            </span>
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {/* Chat list */}
        <aside className={cx('flex w-full flex-col border-r border-slate-200 bg-white md:w-80 md:shrink-0', selected && 'hidden md:flex')}>
          <div className="space-y-3 border-b border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <h1 className="text-lg font-semibold text-slate-900">WhatsApp</h1>
              <Button variant="secondary" className="px-2.5 py-1.5" onClick={() => setNewChat(true)} title="Message a number"><MessageCirclePlus className="size-4" /> New</Button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or lead" className="pl-9" />
            </div>
            <div className="flex flex-wrap gap-1">
              {FILTERS.filter((f) => !f.viewAll || d?.canViewAll).map((f) => (
                <button key={f.key} onClick={() => setFilter(f.key)} className={cx('rounded-full px-2.5 py-1 text-xs font-medium', filter === f.key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>
                  {f.label}{f.key === 'unread' && d?.unread ? ` · ${d.unread}` : ''}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {inbox.isLoading ? <Spinner /> : !d?.items.length ? (
              <p className="p-8 text-center text-sm text-slate-500">{q ? 'No chats match.' : filter === 'open' ? 'No chats yet. When customers write to your WhatsApp number, their messages show up here.' : 'Nothing here.'}</p>
            ) : d.items.map((c) => (
              <button key={c.id} onClick={() => open(c.id)} className={cx('flex w-full gap-3 border-b border-slate-100 px-3 py-3 text-left hover:bg-slate-50', selected === c.id && 'bg-brand-50/60 hover:bg-brand-50/60')}>
                <div className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800">{initials(c.name ?? c.lead?.name ?? '')}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={cx('truncate text-sm', c.unread ? 'font-semibold text-slate-900' : 'font-medium text-slate-800')}>{c.name ?? c.lead?.name ?? showPhone(c.phone)}</span>
                    <span className={cx('shrink-0 text-xs', c.unread ? 'font-medium text-emerald-700' : 'text-slate-400')}>{whenShort(c.lastMessageAt)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-slate-500">{c.lastPreview ?? showPhone(c.phone)}</span>
                    {c.unread > 0 && <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">{[c.lead?.code, c.assignedTo?.name ?? (d.canViewAll ? 'Unassigned' : null)].filter(Boolean).join(' · ')}</div>
                </div>
              </button>
            ))}
          </div>
        </aside>

        {/* Thread */}
        <section className={cx('min-w-0 flex-1 flex-col bg-[#f4f1ec]', selected ? 'flex' : 'hidden md:flex')}>
          {selected ? <Thread key={selected} id={selected} canViewAll={!!d?.canViewAll} live={!!d?.live} onBack={() => setParams({})} /> : (
            <div className="grid flex-1 place-items-center p-8 text-center text-sm text-slate-500">
              <div>
                <MessageCirclePlus className="mx-auto mb-3 size-10 text-slate-300" />
                Pick a chat on the left, or start one with <b>New</b>.
              </div>
            </div>
          )}
        </section>
      </div>

      <NewChatModal open={newChat} onClose={() => setNewChat(false)} onStarted={(id) => { setNewChat(false); open(id); }} />
      <SimulateModal open={simulating} onClose={() => setSimulating(false)} onDone={(id) => { setSimulating(false); qc.invalidateQueries({ queryKey: ['wa-inbox'] }); if (id) open(id); }} />
    </div>
  );
}

function StatusIcon({ m }: { m: WaMessage }) {
  if (m.status === 'test') return <span title="Test mode: kept here, not sent" className="text-[10px] font-medium uppercase tracking-wide text-slate-400">test</span>;
  if (m.status === 'queued' || m.status === 'sending') return <span title="Sending"><Clock className="size-3.5 text-slate-400" /></span>;
  if (m.status === 'sent') return <span title="Sent"><Check className="size-3.5 text-slate-400" /></span>;
  if (m.status === 'delivered') return <span title="Delivered"><CheckCheck className="size-3.5 text-slate-400" /></span>;
  if (m.status === 'read') return <span title="Read"><CheckCheck className="size-3.5 text-sky-500" /></span>;
  if (m.status === 'failed') return <span title={m.error ?? 'Not sent'}><AlertCircle className="size-3.5 text-red-500" /></span>;
  return null;
}

/** Make links in message text clickable. */
function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return <>{parts.map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer" className="break-all text-sky-700 underline">{p}</a> : p))}</>;
}

function Thread({ id, canViewAll, live, onBack }: { id: string; canViewAll: boolean; live: boolean; onBack: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const can = useCan();
  const { data: me } = useMe();
  const meta = useSalesMeta();
  const [text, setText] = useState('');
  const [templating, setTemplating] = useState(false);
  const [linking, setLinking] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const t = useQuery({ queryKey: ['wa-thread', id], queryFn: () => get<WaThread>(`/whatsapp/conversations/${id}`), refetchInterval: 5_000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['wa-thread', id] }); qc.invalidateQueries({ queryKey: ['wa-inbox'] }); qc.invalidateQueries({ queryKey: ['wa-unread'] }); };
  const count = t.data?.messages.length ?? 0;
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [count]);
  useEffect(() => { if (t.data) qc.invalidateQueries({ queryKey: ['wa-unread'] }); }, [t.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useMutation({
    mutationFn: () => post(`/whatsapp/conversations/${id}/messages`, { text }),
    onSuccess: () => { setText(''); refresh(); },
    onError: (e: Error) => toast('err', e.message),
  });
  const change = useMutation({
    mutationFn: (b: Record<string, unknown>) => patch(`/whatsapp/conversations/${id}`, b),
    onSuccess: refresh,
    onError: (e: Error) => toast('err', e.message),
  });
  const makeLead = useMutation({
    mutationFn: () => post(`/whatsapp/conversations/${id}/lead`),
    onSuccess: () => { toast('ok', 'Lead created'); refresh(); },
    onError: (e: Error) => toast('err', e.message),
  });

  const groups = useMemo(() => {
    const out: { day: string; items: WaMessage[] }[] = [];
    for (const m of t.data?.messages ?? []) {
      const day = dayLabel(m.createdAt);
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)!.items.push(m);
    }
    return out;
  }, [t.data?.messages]);

  if (t.isLoading) return <Spinner />;
  if (t.error || !t.data) return <div className="p-6"><ErrorText error={t.error} /></div>;
  const c = t.data;
  const title = c.name ?? c.lead?.name ?? showPhone(c.phone);
  const hoursLeft = c.windowEndsAt ? Math.max(0, Math.round((+new Date(c.windowEndsAt) - Date.now()) / 3600_000)) : 0;

  return (
    <>
      <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5">
        <button onClick={onBack} className="rounded p-1 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Back to chats"><ArrowLeft className="size-5" /></button>
        <div className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800">{initials(title)}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-slate-900">{title}</div>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
            <span>{showPhone(c.phone)}</span>
            {c.lead ? (
              <Link to={`/sales/leads/${c.lead.id}`} className="inline-flex items-center gap-1 hover:text-brand-700">
                · <span className="font-mono">{c.lead.code}</span>
                <span className={cx('rounded px-1.5 py-px text-[11px] font-medium', stageColor(c.lead.stage.color).badge)}>{c.lead.stage.name}</span>
              </Link>
            ) : <span>· no lead</span>}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {!c.lead && can('leads.create') && <Button variant="secondary" className="px-2.5 py-1.5" loading={makeLead.isPending} onClick={() => makeLead.mutate()}><UserPlus className="size-4" /> Make lead</Button>}
          {!c.lead && <Button variant="secondary" className="px-2.5 py-1.5" onClick={() => setLinking(true)}><Link2 className="size-4" /> Link lead</Button>}
          {canViewAll && (
            <Select value={c.assignedTo?.id ?? ''} onChange={(e) => change.mutate({ assignedToId: e.target.value || null })} className="w-40 py-1.5" aria-label="Handled by">
              <option value="">Unassigned</option>
              {meta.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          )}
          <Button variant="ghost" className="px-2.5 py-1.5" onClick={() => change.mutate({ closed: !c.closed })}>{c.closed ? 'Reopen' : 'Close chat'}</Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-8">
        {groups.map((g) => (
          <div key={g.day} className="space-y-1.5">
            <div className="sticky top-0 z-10 flex justify-center py-2"><span className="rounded-md bg-white/90 px-2.5 py-0.5 text-[11px] font-medium text-slate-500 shadow-sm">{g.day}</span></div>
            {g.items.map((m) => (
              <div key={m.id} className={cx('flex', m.outgoing ? 'justify-end' : 'justify-start')}>
                <div className={cx('max-w-[85%] rounded-lg px-3 py-1.5 text-sm shadow-sm sm:max-w-[70%]', m.outgoing ? 'rounded-tr-sm bg-[#d9fdd3] text-slate-900' : 'rounded-tl-sm bg-white text-slate-900', m.status === 'failed' && 'ring-1 ring-red-300')}>
                  {(m.auto || m.templateName) && (
                    <div className="mb-0.5 flex items-center gap-1 text-[11px] font-medium text-emerald-800/80">
                      {m.auto ? <><Bot className="size-3" /> Automatic · {AUTO_LABEL[m.auto] ?? m.auto}</> : <><FileText className="size-3" /> Template · {m.templateName}</>}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words"><Linkify text={m.body} /></div>
                  <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] text-slate-500">
                    {m.outgoing && m.sentBy && <span>{m.sentBy.name} ·</span>}
                    <span>{timeOf(m.createdAt)}</span>
                    {m.outgoing && <StatusIcon m={m} />}
                  </div>
                  {m.status === 'failed' && m.error && <div className="mt-1 text-xs text-red-600">Not sent: {m.error}</div>}
                </div>
              </div>
            ))}
          </div>
        ))}
        {!count && <p className="py-10 text-center text-sm text-slate-500">No messages yet. The first message to a customer has to be a template.</p>}
        <div ref={bottom} />
      </div>

      <footer className="border-t border-slate-200 bg-white p-3">
        {c.windowOpen ? (
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate(); }}>
            <Button type="button" variant="ghost" className="px-2.5" title="Send a template" onClick={() => setTemplating(true)}><FileText className="size-5" /></Button>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder={live ? 'Type a message' : 'Type a message (test mode: not sent)'}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (text.trim()) send.mutate(); } }}
              className="max-h-40 min-h-10 flex-1 resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:ring-4 focus:ring-brand-100/70" />
            <Button type="submit" loading={send.isPending} disabled={!text.trim()} aria-label="Send"><Send className="size-4" /></Button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">
              {c.lastInboundAt ? 'The customer has not written in the last 24 hours,' : 'The customer has not written yet,'} so WhatsApp only allows an approved template.
            </p>
            <Button onClick={() => setTemplating(true)}><FileText className="size-4" /> Send template</Button>
          </div>
        )}
        {c.windowOpen && hoursLeft <= 3 && <p className="mt-1.5 text-xs text-amber-700">Free replies close in about {hoursLeft || 'less than 1'} hour{hoursLeft === 1 ? '' : 's'}; after that only templates can be sent.</p>}
      </footer>

      <TemplateModal open={templating} onClose={() => setTemplating(false)} conversationId={id} live={live}
        defaults={{ name: c.lead?.name ?? c.name ?? '', company: me?.company?.name ?? '', staff: me?.name ?? '' }}
        onSent={() => { setTemplating(false); refresh(); }} />
      <LinkLeadModal open={linking} onClose={() => setLinking(false)} onPick={(leadId) => { setLinking(false); change.mutate({ leadId }); }} />
    </>
  );
}

function TemplateModal({ open, onClose, conversationId, live, defaults, onSent }: { open: boolean; onClose: () => void; conversationId: string; live: boolean; defaults: Record<string, string>; onSent: () => void }) {
  const toast = useToast();
  const list = useQuery({ queryKey: ['wa-templates'], queryFn: () => get<{ items: WaTemplate[] }>('/whatsapp/templates'), enabled: open });
  const [pick, setPick] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const usable = (list.data?.items ?? []).filter((t) => !live || t.status === 'approved');
  const tpl = usable.find((t) => t.id === pick) ?? null;
  useEffect(() => {
    if (!tpl) return;
    setValues(Object.fromEntries(tpl.values.map((v) => [v, defaults[v] ?? ''])));
  }, [tpl?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) { setPick(''); setValues({}); } }, [open]);
  const send = useMutation({
    mutationFn: () => post(`/whatsapp/conversations/${conversationId}/messages`, { templateId: pick, values }),
    onSuccess: () => { toast('ok', live ? 'Sending' : 'Saved (test mode: not sent)'); onSent(); },
    onError: (e: Error) => toast('err', e.message),
  });
  const preview = tpl ? tpl.body.replace(/{{\s*([a-z0-9_]+)\s*}}/gi, (_, k: string) => values[k]?.trim() || `{{${k}}}`) : '';
  return (
    <Modal open={open} onClose={onClose} title="Send a template" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!tpl} loading={send.isPending} onClick={() => send.mutate()}><Send className="size-4" /> Send</Button></>}>
      {list.isLoading ? <Spinner /> : !usable.length ? (
        <p className="text-sm text-slate-600">{live ? 'No template is approved by Meta yet. Send templates for approval under WhatsApp → Templates.' : 'No templates yet. Add one under WhatsApp → Templates.'}</p>
      ) : (
        <>
          <Field label="Template">
            <Select value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Pick a template…</option>
              {usable.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.language}){!live ? ` · ${TEMPLATE_STATUS[t.status].label}` : ''}</option>)}
            </Select>
          </Field>
          {tpl && (
            <>
              {tpl.values.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {tpl.values.map((v) => (
                    <Field key={v} label={VALUE_LABELS[v] ?? v}>
                      <Input value={values[v] ?? ''} onChange={(e) => setValues({ ...values, [v]: e.target.value })} />
                    </Field>
                  ))}
                </div>
              )}
              <div>
                <div className="mb-1.5 text-sm font-medium text-slate-600">Preview</div>
                <div className="rounded-lg bg-[#f4f1ec] p-3"><div className="ml-auto max-w-[90%] whitespace-pre-wrap rounded-lg rounded-tr-sm bg-[#d9fdd3] px-3 py-2 text-sm shadow-sm">{preview}</div></div>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

function LinkLeadModal({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (leadId: string) => void }) {
  const [q, setQ] = useState('');
  const leads = useQuery({
    queryKey: ['wa-lead-search', q],
    queryFn: () => get<{ items: { id: string; code: string; name: string; phone: string }[] }>(`/sales/leads?q=${encodeURIComponent(q.trim())}&pageSize=8`),
    enabled: open && q.trim().length >= 2,
  });
  useEffect(() => { if (!open) setQ(''); }, [open]);
  return (
    <Modal open={open} onClose={onClose} title="Link this chat to a lead">
      <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, phone or lead code" />
      {leads.isFetching ? <Spinner /> : (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {(leads.data?.items ?? []).map((l) => (
            <button key={l.id} onClick={() => onPick(l.id)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-slate-50">
              <span><span className="font-medium">{l.name}</span> <span className="text-slate-500">{l.phone}</span></span>
              <span className="font-mono text-xs text-slate-500">{l.code}</span>
            </button>
          ))}
          {q.trim().length >= 2 && !leads.data?.items.length && <p className="p-4 text-center text-sm text-slate-500">No leads found.</p>}
          {q.trim().length < 2 && <p className="p-4 text-center text-sm text-slate-500">Type at least 2 letters.</p>}
        </div>
      )}
    </Modal>
  );
}

function NewChatModal({ open, onClose, onStarted }: { open: boolean; onClose: () => void; onStarted: (id: string) => void }) {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  useEffect(() => { if (!open) { setPhone(''); setName(''); } }, [open]);
  const start = useMutation({ mutationFn: () => post<WaConversation>('/whatsapp/conversations', { phone, name: name || undefined }), onSuccess: (c) => onStarted(c.id) });
  return (
    <Modal open={open} onClose={onClose} title="Message a number" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={start.isPending} disabled={!phone.trim()} onClick={() => start.mutate()}>Open chat</Button></>}>
      <Field label="Phone number" hint="With country code, or a 10-digit Indian number. If it belongs to a lead, the chat is linked to it.">
        <Input autoFocus value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98470 12345" inputMode="tel" />
      </Field>
      <Field label="Name (optional)"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <p className="text-xs text-slate-500">WhatsApp only lets a business start a chat with an approved template.</p>
      <ErrorText error={start.error} />
    </Modal>
  );
}

function SimulateModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (conversationId?: string) => void }) {
  const [f, setF] = useState({ phone: '', name: '', text: '' });
  useEffect(() => { if (!open) setF({ phone: '', name: '', text: '' }); }, [open]);
  const sim = useMutation({ mutationFn: () => post<{ conversationId?: string }>('/whatsapp/simulate', { phone: f.phone, name: f.name || undefined, text: f.text }), onSuccess: (r) => onDone(r.conversationId) });
  return (
    <Modal open={open} onClose={onClose} title="Pretend a customer wrote in" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={sim.isPending} disabled={!f.phone.trim() || !f.text.trim()} onClick={() => sim.mutate()}>Receive message</Button></>}>
      <p className="text-sm text-slate-600">Test mode only. The message arrives as if the customer sent it, so you can try the inbox, automatic leads and notifications before connecting.</p>
      <Field label="Customer phone"><Input autoFocus value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98470 12345" inputMode="tel" /></Field>
      <Field label="Customer WhatsApp name (optional)"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Message"><textarea value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} rows={3} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:ring-4 focus:ring-brand-100/70" /></Field>
      <ErrorText error={sim.error} />
    </Modal>
  );
}


