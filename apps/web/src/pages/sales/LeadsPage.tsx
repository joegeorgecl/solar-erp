import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ChevronLeft, ChevronRight, KanbanSquare, MessageCircle, Phone, Plus, Search, Table2, Upload, X } from 'lucide-react';
import { Badge, Button, Card, Input, PageHeader, Select, Spinner, cx, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { INTENT_STYLE, followUpLabel, stageColor, telLink, useSalesMeta, waLink, type Lead, type LeadList, type Stage } from '../../lib/sales';
import LeadForm from './LeadForm';

const FILTER_KEYS = ['q', 'stageId', 'sourceId', 'intent', 'assignedToId', 'telecallerId', 'due', 'status', 'regionId', 'sort'] as const;

export default function LeadsPage() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'board' ? 'board' : 'table';
  const page = Number(params.get('page') ?? 1);
  const can = useCan();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useSalesMeta();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState(params.get('q') ?? '');

  const query = new URLSearchParams();
  for (const k of FILTER_KEYS) if (params.get(k) && !(view === 'board' && k === 'stageId')) query.set(k, params.get(k)!);
  query.set('page', view === 'board' ? '1' : String(page));
  query.set('pageSize', view === 'board' ? '500' : '50');
  const leads = useQuery({ queryKey: ['leads', query.toString()], queryFn: () => get<LeadList>(`/sales/leads?${query}`), placeholderData: keepPreviousData });

  const setFilter = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    p.delete('page');
    setParams(p);
    setSelected([]);
  };

  const [bulkRole, setBulkRole] = useState<'executive' | 'telecaller' | 'manager'>('executive');
  const bulk = useMutation({
    mutationFn: (assignedToId: string | null) => post<{ updated: number }>('/sales/leads/bulk-assign', { leadIds: selected, assignedToId, role: bulkRole }),
    onSuccess: (r) => { toast('ok', `${r.updated} lead${r.updated === 1 ? '' : 's'} reassigned`); setSelected([]); qc.invalidateQueries({ queryKey: ['leads'] }); },
    onError: (e) => toast('err', (e as Error).message),
  });

  const moveStage = useMutation({
    mutationFn: ({ lead, stageId }: { lead: Lead; stageId: string }) => post(`/sales/leads/${lead.id}/stage`, { stageId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['leads'] }),
    onError: (e) => toast('err', (e as Error).message),
  });

  if (!meta || (leads.isLoading && !leads.data)) return <Spinner />;
  const data = leads.data!;
  const activeFilters = FILTER_KEYS.filter((k) => k !== 'q' && k !== 'sort' && k !== 'stageId' && params.get(k));
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader
        title="Leads"
        subtitle={`${data.total.toLocaleString('en-IN')} lead${data.total === 1 ? '' : 's'}${activeFilters.length || params.get('q') ? ' match your filters' : ''}`}
        actions={
          <>
            {can('leads.import') && <Link to="/sales/import"><Button variant="secondary"><Upload className="size-4" /> Import</Button></Link>}
            {can('leads.create') && <Button onClick={() => setAdding(true)}><Plus className="size-4" /> Add lead</Button>}
          </>
        }
      />

      {/* Quick chips */}
      <div className="mb-3 flex flex-wrap gap-2">
        <Chip active={params.get('due') === 'today'} onClick={() => setFilter('due', params.get('due') === 'today' ? null : 'today')} tone="amber">
          <CalendarClock className="size-3.5" /> Due today <b>{data.dueToday}</b>
        </Chip>
        <Chip active={params.get('due') === 'overdue'} onClick={() => setFilter('due', params.get('due') === 'overdue' ? null : 'overdue')} tone="red">
          Overdue <b>{data.overdue}</b>
        </Chip>
        {view === 'table' && (
          <>
            <span className="mx-1 w-px self-stretch bg-slate-200" />
            {meta.stages.map((s) => (
              <Chip key={s.id} active={params.get('stageId') === s.id} onClick={() => setFilter('stageId', params.get('stageId') === s.id ? null : s.id)}>
                <span className={cx('size-2 rounded-full', stageColor(s.color).dot)} /> {s.name} <b>{data.stageCounts[s.id] ?? 0}</b>
              </Chip>
            ))}
          </>
        )}
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form className="relative w-72" onSubmit={(e) => { e.preventDefault(); setFilter('q', search.trim() || null); }}>
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input placeholder="Search name, phone, code, city" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => search !== (params.get('q') ?? '') && setFilter('q', search.trim() || null)} className="pl-9" />
        </form>
        <FilterSelect value={params.get('sourceId')} onChange={(v) => setFilter('sourceId', v)} label="All sources" options={meta.sources.map((s) => [s.id, s.name])} />
        <FilterSelect value={params.get('intent')} onChange={(v) => setFilter('intent', v)} label="Any intent" options={[['HOT', 'Hot'], ['WARM', 'Warm'], ['COLD', 'Cold']]} />
        <FilterSelect value={params.get('assignedToId')} onChange={(v) => setFilter('assignedToId', v)} label="Any sales executive" options={[['none', 'Unassigned'], ...meta.users.map((u) => [u.id, u.name] as [string, string])]} />
        <FilterSelect value={params.get('telecallerId')} onChange={(v) => setFilter('telecallerId', v)} label="Any telecaller" options={[['none', 'No telecaller'], ...meta.users.map((u) => [u.id, u.name] as [string, string])]} />
        {meta.regions.length > 0 && <FilterSelect value={params.get('regionId')} onChange={(v) => setFilter('regionId', v)} label="All regions" options={meta.regions.map((r) => [r.id, r.name])} />}
        <FilterSelect value={params.get('status')} onChange={(v) => setFilter('status', v)} label="Open, won & lost" options={[['open', 'Open only'], ['won', 'Won'], ['lost', 'Lost']]} />
        {view === 'table' && (
          <FilterSelect value={params.get('sort')} onChange={(v) => setFilter('sort', v)} label="Newest first" options={[['oldest', 'Oldest first'], ['updated', 'Recently updated'], ['followup', 'Next follow-up'], ['name', 'Name A–Z']]} />
        )}
        {(activeFilters.length > 0 || params.get('q')) && (
          <Button variant="ghost" onClick={() => { setSearch(''); setParams(view === 'board' ? { view: 'board' } : {}); }}><X className="size-4" /> Clear</Button>
        )}
        <div className="ml-auto flex rounded-lg border border-slate-300 bg-white p-0.5 shadow-sm">
          <ViewBtn active={view === 'table'} onClick={() => { const p = new URLSearchParams(params); p.delete('view'); setParams(p); }}><Table2 className="size-4" /> Table</ViewBtn>
          <ViewBtn active={view === 'board'} onClick={() => { const p = new URLSearchParams(params); p.set('view', 'board'); p.delete('page'); setParams(p); }}><KanbanSquare className="size-4" /> Board</ViewBtn>
        </div>
      </div>

      {selected.length > 0 && can('leads.assign') && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-sm">
          <b>{selected.length} selected</b>
          <span>Set</span>
          <div className="w-40">
            <Select value={bulkRole} onChange={(e) => setBulkRole(e.target.value as typeof bulkRole)}>
              <option value="executive">Sales executive</option>
              <option value="telecaller">Telecaller</option>
              <option value="manager">Manager</option>
            </Select>
          </div>
          <span>to</span>
          <div className="w-56">
            <Select defaultValue="" onChange={(e) => e.target.value && bulk.mutate(e.target.value === 'none' ? null : e.target.value)} disabled={bulk.isPending}>
              <option value="" disabled>Pick a person…</option>
              <option value="none">Nobody</option>
              {meta.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </div>
          <Button variant="ghost" onClick={() => setSelected([])}>Cancel</Button>
        </div>
      )}

      {view === 'table' ? (
        <>
          <LeadTable leads={data.items} selectable={can('leads.assign')} selected={selected} setSelected={setSelected} onOpen={(l) => nav(`/sales/leads/${l.id}`)} />
          {pages > 1 && (
            <div className="mt-4 flex items-center justify-end gap-3 text-sm text-slate-600">
              Page {page} of {pages}
              <Button variant="secondary" disabled={page <= 1} onClick={() => { const p = new URLSearchParams(params); p.set('page', String(page - 1)); setParams(p); }}><ChevronLeft className="size-4" /></Button>
              <Button variant="secondary" disabled={page >= pages} onClick={() => { const p = new URLSearchParams(params); p.set('page', String(page + 1)); setParams(p); }}><ChevronRight className="size-4" /></Button>
            </div>
          )}
        </>
      ) : (
        <Board stages={meta.stages} leads={data.items} canMove={can('leads.edit')} onMove={(lead, stageId) => moveStage.mutate({ lead, stageId })} onOpen={(l) => nav(`/sales/leads/${l.id}`)} truncated={data.total > data.items.length} />
      )}

      {adding && <LeadForm onClose={() => setAdding(false)} onSaved={(l) => { setAdding(false); toast('ok', `${l.code} added`); nav(`/sales/leads/${l.id}`); }} />}
    </div>
  );
}

function LeadTable({ leads, selectable, selected, setSelected, onOpen }: { leads: Lead[]; selectable: boolean; selected: string[]; setSelected: (v: string[]) => void; onOpen: (l: Lead) => void }) {
  const all = leads.length > 0 && leads.every((l) => selected.includes(l.id));
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
          <tr>
            {selectable && (
              <th className="w-10 px-4 py-3">
                <input type="checkbox" aria-label="Select all" className="accent-brand-600" checked={all} onChange={() => setSelected(all ? [] : leads.map((l) => l.id))} />
              </th>
            )}
            {['Lead', 'Phone', 'Stage', 'Intent', 'Source', 'Sales executive', 'Telecaller', 'Next follow-up', 'Latest remark', 'Created'].map((h) => <th key={h} className="whitespace-nowrap px-4 py-3.5 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {leads.map((l) => {
            const fu = followUpLabel(l.nextFollowUpAt);
            return (
              <tr key={l.id} onClick={() => onOpen(l)} className={cx('cursor-pointer hover:bg-slate-50', selected.includes(l.id) && 'bg-brand-50/50')}>
                {selectable && (
                  <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`Select ${l.name}`} className="accent-brand-600" checked={selected.includes(l.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, l.id] : selected.filter((x) => x !== l.id))} />
                  </td>
                )}
                <td className="px-4 py-3.5">
                  <div className="min-w-40 whitespace-nowrap font-medium text-slate-900">{l.name}</div>
                  <div className="mt-0.5 whitespace-nowrap text-xs text-slate-500">{l.code}{l.city && <> · {l.city}</>}</div>
                </td>
                <td className="whitespace-nowrap px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-700">{l.phone}</span>
                    <a href={telLink(l.phone)} title="Call" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-600"><Phone className="size-3.5" /></a>
                    <a href={waLink(l.phone)} target="_blank" rel="noreferrer" title="WhatsApp" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-emerald-600"><MessageCircle className="size-3.5" /></a>
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3.5"><StageBadge stage={l.stage} /></td>
                <td className="px-4 py-3.5"><IntentBadge intent={l.intent} /></td>
                <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">{l.source?.name ?? <span className="text-slate-300">—</span>}</td>
                <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">{l.assignedTo?.name ?? <span className="text-slate-400">Unassigned</span>}</td>
                <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">{l.telecaller?.name ?? <span className="text-slate-300">—</span>}</td>
                <td className="whitespace-nowrap px-4 py-3.5">{fu ? <Badge color={fu.tone}>{fu.text}</Badge> : <span className="text-slate-300">—</span>}</td>
                <td className="max-w-64 truncate px-4 py-3.5 text-slate-600" title={l.latestRemark ?? ''}>{l.latestRemark ?? <span className="text-slate-300">—</span>}</td>
                <td className="whitespace-nowrap px-4 py-3.5 text-slate-500">{new Date(l.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!leads.length && <div className="p-12 text-center text-sm text-slate-500">No leads found. Try clearing filters, or add a lead.</div>}
    </Card>
  );
}

function Board({ stages, leads, canMove, onMove, onOpen, truncated }: { stages: Stage[]; leads: Lead[]; canMove: boolean; onMove: (l: Lead, stageId: string) => void; onOpen: (l: Lead) => void; truncated: boolean }) {
  const [over, setOver] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  return (
    <>
      {truncated && <p className="mb-2 text-sm text-amber-700">Showing the first 500 leads. Use filters to narrow down.</p>}
      <div className="flex gap-3 overflow-x-auto pb-4">
        {stages.map((s) => {
          const items = leads.filter((l) => l.stageId === s.id);
          return (
            <div
              key={s.id}
              className={cx('flex w-72 shrink-0 flex-col rounded-xl bg-slate-100/80 transition', over === s.id && 'ring-2 ring-brand-400')}
              onDragOver={(e) => { if (canMove && dragId) { e.preventDefault(); setOver(s.id); } }}
              onDragLeave={() => setOver(null)}
              onDrop={() => {
                const lead = leads.find((l) => l.id === dragId);
                if (lead && lead.stageId !== s.id) onMove(lead, s.id);
                setOver(null);
                setDragId(null);
              }}
            >
              <div className={cx('flex items-center justify-between border-t-4 rounded-t-xl px-3 py-2.5', stageColor(s.color).head)}>
                <span className="text-sm font-semibold text-slate-800">{s.name}</span>
                <span className="rounded-full bg-white px-2 text-xs font-medium text-slate-600">{items.length}</span>
              </div>
              <div className="flex max-h-[calc(100vh-320px)] min-h-24 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {items.map((l) => {
                  const fu = followUpLabel(l.nextFollowUpAt);
                  return (
                    <div
                      key={l.id}
                      draggable={canMove}
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', l.id); e.dataTransfer.effectAllowed = 'move'; setDragId(l.id); }}
                      onDragEnd={() => setDragId(null)}
                      onClick={() => onOpen(l)}
                      className={cx('cursor-pointer rounded-lg border border-slate-200 bg-white p-3 shadow-sm hover:border-brand-300', dragId === l.id && 'opacity-50')}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-medium text-slate-900">{l.name}</div>
                        <IntentBadge intent={l.intent} />
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">{l.code} · {l.phone}</div>
                      {l.latestRemark && <p className="mt-2 line-clamp-2 text-xs text-slate-600">{l.latestRemark}</p>}
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="text-slate-500">{l.assignedTo?.name ?? 'Unassigned'}</span>
                        {fu && <span className={cx(fu.tone === 'red' ? 'text-red-600' : fu.tone === 'amber' ? 'text-amber-700' : 'text-slate-500')}>{fu.text}</span>}
                      </div>
                    </div>
                  );
                })}
                {!items.length && <div className="py-6 text-center text-xs text-slate-400">{canMove ? 'Drop leads here' : 'No leads'}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function StageBadge({ stage }: { stage: { name: string; color: string } }) {
  return <span className={cx('inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium', stageColor(stage.color).badge)}><span className={cx('size-1.5 rounded-full', stageColor(stage.color).dot)} />{stage.name}</span>;
}

export const intentLabel = (i: string) => i[0] + i.slice(1).toLowerCase();

export function IntentBadge({ intent }: { intent: keyof typeof INTENT_STYLE }) {
  return <span className={cx('inline-flex rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset', INTENT_STYLE[intent])}>{intentLabel(intent)}</span>;
}

function Chip({ active, onClick, children, tone }: { active: boolean; onClick: () => void; children: React.ReactNode; tone?: 'amber' | 'red' }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition [&_b]:font-semibold',
        active ? 'border-brand-500 bg-brand-600 text-white' : tone === 'red' ? 'border-red-200 bg-white text-red-700 hover:bg-red-50' : tone === 'amber' ? 'border-amber-200 bg-white text-amber-800 hover:bg-amber-50' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
      )}
    >
      {children}
    </button>
  );
}

function FilterSelect({ value, onChange, label, options }: { value: string | null; onChange: (v: string | null) => void; label: string; options: [string, string][] }) {
  return (
    <div className="w-44">
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={value ? 'font-medium text-brand-700 ring-2 ring-brand-200' : ''}>
        <option value="">{label}</option>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </Select>
    </div>
  );
}

function ViewBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={cx('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium', active ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100')}>{children}</button>;
}
