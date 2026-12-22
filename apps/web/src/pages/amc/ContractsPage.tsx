import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Plus, RefreshCw, Search, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, cx, fmtDate, useToast } from '../../components/ui';
import { get, post } from '../../lib/api';
import { AMC_STATUS, SITE_STATE, TICKET_STATUS, nameOf, termText, useAmcMeta, visitsText, type AmcStatus, type SiteRef, type TicketStatus } from '../../lib/amc';
import { downloadCsv, rupees, shortDate, todayKey } from '../../lib/ops';
import { SitePicker, useAmcRefresh } from './shared';

interface ContractRow {
  id: string; code: string; status: AmcStatus; packageName: string; termMonths: number; price: number | null; visits: Record<string, number>;
  startDate: string | null; endDate: string | null; renewed: boolean; upcoming: boolean; visitsTotal: number; visitsDone: number;
  project: { id: string; code: string; name: string; city: string | null; phone: string };
}

const TABS: [string, string][] = [['active', 'Active'], ['expiring', 'Expiring in 30 days'], ['planned', 'Starts on completion'], ['expired', 'Expired'], ['cancelled', 'Cancelled'], ['all', 'All']];

function useDebounced(q: string) {
  const [d, setD] = useState('');
  useEffect(() => { const t = setTimeout(() => setD(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  return d;
}

function Stat({ label, value, tone, onClick }: { label: string; value?: number; tone: string; onClick: () => void }) {
  return (
    <Card className="cursor-pointer p-4 hover:border-brand-300">
      <button type="button" onClick={onClick} className="w-full text-left">
        <div className={cx('text-2xl font-semibold tabular-nums', value ? tone : 'text-slate-400')}>{value ?? '—'}</div>
        <div className="mt-1 text-sm text-slate-600">{label}</div>
      </button>
    </Card>
  );
}

export function ContractsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'active';
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [add, setAdd] = useState(false);
  const { data: meta } = useAmcMeta();
  const qs = new URLSearchParams({ tab, ...(dq && { q: dq }) });
  const { data, isLoading } = useQuery({ queryKey: ['amc-contracts', qs.toString()], queryFn: () => get<{ items: ContractRow[]; counts: Record<string, number> }>(`/amc/contracts?${qs}`) });
  const c = data?.counts;
  const go = (k: string) => setParams(k === 'active' ? {} : { tab: k });
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="AMC contracts" subtitle="Annual maintenance contracts by site. Each active AMC raises its visit tickets as they fall due."
        actions={<>
          {!!data?.items.length && <Button variant="secondary" onClick={() => downloadCsv(`amc-contracts-${todayKey()}.csv`, ['AMC', 'Site', 'Customer', 'Phone', 'Package', 'Term (months)', 'Price', 'Start', 'End', 'Visits done', 'Visits', 'Status', 'Renewed'], data.items.map((x) => [x.code, x.project.code, x.project.name, x.project.phone, x.packageName, x.termMonths, x.price, x.startDate?.slice(0, 10), x.endDate?.slice(0, 10), x.visitsDone, x.visitsTotal, AMC_STATUS[x.status].label, x.renewed ? 'Yes' : '']))}>Export</Button>}
          {meta?.can.manage && <Button onClick={() => setAdd(true)}><Plus className="size-4" /> Add AMC</Button>}
        </>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Active" value={c?.active} tone="text-green-700" onClick={() => go('active')} />
        <Stat label="Expiring in 30 days" value={c?.expiring} tone="text-amber-700" onClick={() => go('expiring')} />
        <Stat label="Waiting for installation" value={c?.planned} tone="text-slate-900" onClick={() => go('planned')} />
        <Stat label="Expired in the last 30 days" value={c?.expiredRecent} tone="text-red-600" onClick={() => go('expired')} />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-slate-200">
        {TABS.map(([k, l]) => <button key={k} onClick={() => go(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>)}
      </div>
      <div className="mb-4 relative w-72"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="AMC, customer, site or package" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
      {isLoading ? <Spinner /> : !data?.items.length ? (
        <Card className="p-10 text-center text-sm text-slate-500">{tab === 'active' ? 'No active AMCs yet. Plan one on a project, or add one to a completed site with "Add AMC".' : 'No contracts here.'}</Card>
      ) : (
        <Table head={['AMC', 'Site', 'Package', 'Term', 'Visits done', 'Status']}>
          {data.items.map((x) => (
            <tr key={x.id} className="hover:bg-slate-50">
              <td className="px-4 py-3"><Link to={`/amc/contracts/${x.id}`} className="font-medium hover:text-brand-700">{x.code}</Link>{x.price != null && <div className="text-xs text-slate-500">{rupees(x.price)} + GST</div>}</td>
              <td className="px-4 py-3"><div className="font-medium">{x.project.name}</div><div className="text-xs text-slate-500">{[x.project.code, x.project.city].filter(Boolean).join(' · ')}</div></td>
              <td className="px-4 py-3"><div>{x.packageName}</div><div className="text-xs text-slate-500">{visitsText(x.visits, meta?.types)}</div></td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{x.startDate ? `${shortDate(x.startDate, true)} – ${shortDate(x.endDate, true)}` : termText(x.termMonths)}</td>
              <td className="px-4 py-3 tabular-nums text-slate-600">{x.status === 'PLANNED' ? '—' : `${x.visitsDone} / ${x.visitsTotal}`}</td>
              <td className="px-4 py-3"><Badge color={AMC_STATUS[x.status].color}>{x.upcoming ? 'Starts later' : AMC_STATUS[x.status].label}</Badge>{x.renewed && <div className="mt-1 text-xs text-green-700">Renewed</div>}</td>
            </tr>
          ))}
        </Table>
      )}
      {add && <AddAmcModal onClose={() => setAdd(false)} />}
    </div>
  );
}

/** Add an AMC: a completed site starts on a date; a running project (from its Service tab) starts when it is completed. */
export function AddAmcModal({ onClose, site: fixed }: { onClose: () => void; site?: SiteRef }) {
  const { data: meta } = useAmcMeta();
  const nav = useNavigate();
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [site, setSite] = useState<SiteRef | null>(fixed ?? null);
  const [packageId, setPackageId] = useState('');
  const [startDate, setStartDate] = useState(todayKey());
  const [notes, setNotes] = useState('');
  const running = !!site && site.status !== 'COMPLETED';
  const pkg = meta?.packages.find((p) => p.id === packageId);
  const save = useMutation({
    mutationFn: () => post<{ id: string; code: string }>('/amc/contracts', { projectId: site!.id, packageId, startDate: running ? null : startDate, notes: notes || null }),
    onSuccess: (r) => { refresh(); toast('ok', running ? `${r.code} planned: it starts when the project is completed` : `${r.code} added`); onClose(); nav(`/amc/contracts/${r.id}`); },
  });
  return (
    <Modal open title={running ? 'Plan an AMC' : 'Add an AMC'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!site || !packageId || (!running && !startDate)} loading={save.isPending} onClick={() => save.mutate()}>{running ? 'Plan AMC' : 'Add AMC'}</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-500">{running ? 'The AMC starts on the day the project is completed. Visit tickets are created from then on.' : 'The AMC is active from the start date. Visit tickets are created for visits due from today onwards.'}</p>
        <Field label="Customer site">{fixed ? <div className="text-sm font-medium">{fixed.name} · {fixed.code}</div> : <SitePicker value={site} onChange={setSite} completedOnly autoFocus />}</Field>
        <Field label="Package">
          <Select value={packageId} onChange={(e) => setPackageId(e.target.value)}><option value="">Choose a package…</option>{meta?.packages.map((p) => <option key={p.id} value={p.id}>{p.name} · {termText(p.termMonths)}{p.price != null ? ` · ${rupees(p.price)}` : ''}</option>)}</Select>
        </Field>
        {meta && !meta.packages.length && <p className="text-xs text-amber-700">No AMC packages yet. {meta.can.manage ? <Link className="underline" to="/amc/settings">Create one in AMC settings.</Link> : 'Ask an admin to create one.'}</p>}
        {pkg && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{termText(pkg.termMonths)}: {visitsText(pkg.visits, meta?.types)}, spread evenly over the term.{pkg.description && <><br />{pkg.description}</>}</p>}
        {!running && <Field label="Start date"><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>}
        <Field label="Notes (optional)"><textarea rows={2} maxLength={500} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

interface ContractDetail extends Omit<ContractRow, 'project' | 'renewed' | 'upcoming' | 'visitsTotal' | 'visitsDone'> {
  notes: string | null; cancelReason: string | null; createdAt: string; createdBy: { name: string } | null;
  project: { id: string; code: string; name: string; phone: string; address: string | null; city: string | null; status: string; completedAt: string | null };
  schedule: { id: string; typeKey: string; seq: number; of: number; dueDate: string; skipped: boolean; ticket: { id: string; code: string; status: TicketStatus; closedAt: string | null; assignedTo: { name: string } | null } | null }[];
  renewedFrom: { id: string; code: string } | null; renewals: { id: string; code: string; status: AmcStatus }[];
  otherTickets: { id: string; code: string; summary: string; status: TicketStatus; isComplaint: boolean; createdAt: string }[];
  can: { renew: boolean; cancel: boolean };
}

export function ContractDetailPage() {
  const { id } = useParams();
  const { data: meta } = useAmcMeta();
  const [modal, setModal] = useState<'renew' | 'cancel' | null>(null);
  const { data: c, isLoading } = useQuery({ queryKey: ['amc-contract', id], queryFn: () => get<ContractDetail>(`/amc/contracts/${id}`) });
  if (isLoading || !c) return <Spinner />;
  const done = c.schedule.filter((v) => v.ticket?.status === 'CLOSED').length;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/amc/contracts" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> AMC contracts</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3"><h1 className="text-2xl font-semibold">{c.code}</h1><Badge color={AMC_STATUS[c.status].color}>{AMC_STATUS[c.status].label}</Badge></div>
          <p className="mt-1 text-sm text-slate-500"><Link className="text-brand-700 hover:underline" to={`/ops/projects/${c.project.id}`}>{c.project.name} · {c.project.code}</Link> · added {fmtDate(c.createdAt)}{c.createdBy && ` by ${c.createdBy.name}`}</p>
        </div>
        <div className="flex gap-2">
          {c.can.renew && <Button onClick={() => setModal('renew')}><RefreshCw className="size-4" /> Renew</Button>}
          {c.can.cancel && <Button variant="secondary" onClick={() => setModal('cancel')}><X className="size-4" /> Cancel AMC</Button>}
        </div>
      </div>
      {c.status === 'PLANNED' && <Card className="p-3 text-sm text-slate-600">Starts on the day project {c.project.code} is completed; its visits are planned then.</Card>}
      {c.cancelReason && <Card className="p-3 text-sm text-slate-600">Cancelled: {c.cancelReason}</Card>}
      {(c.renewedFrom || c.renewals.length > 0) && (
        <Card className="p-3 text-sm text-slate-600">
          {c.renewedFrom && <>Renewal of <Link className="font-medium text-brand-700" to={`/amc/contracts/${c.renewedFrom.id}`}>{c.renewedFrom.code}</Link>. </>}
          {c.renewals.map((r) => <span key={r.id}>Renewed as <Link className="font-medium text-brand-700" to={`/amc/contracts/${r.id}`}>{r.code}</Link> ({AMC_STATUS[r.status].label.toLowerCase()}). </span>)}
        </Card>
      )}
      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="p-4"><div className="text-xs text-slate-500">Package</div><div className="mt-1 font-medium">{c.packageName}</div><div className="text-xs text-slate-500">{termText(c.termMonths)}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Term</div><div className="mt-1 font-medium">{c.startDate ? `${shortDate(c.startDate, true)} – ${shortDate(c.endDate, true)}` : 'Starts on completion'}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Visits done</div><div className="mt-1 text-lg font-semibold tabular-nums">{c.schedule.length ? `${done} / ${c.schedule.length}` : '—'}</div><div className="text-xs text-slate-500">{visitsText(c.visits, meta?.types)}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Price</div><div className="mt-1 font-medium">{c.price != null ? `${rupees(c.price)} + GST` : '—'}</div></Card>
      </div>
      {c.notes && <Card className="p-4 text-sm text-slate-700">{c.notes}</Card>}
      {c.schedule.length > 0 && (
        <div>
          <h2 className="mb-2 font-medium">Visit plan</h2>
          <Table head={['Visit', 'Due', 'Ticket', 'Who', 'Status']}>
            {c.schedule.map((v) => (
              <tr key={v.id} className={cx(v.skipped && !v.ticket && 'text-slate-400')}>
                <td className="px-4 py-3">{nameOf(meta?.types, v.typeKey)} <span className="text-slate-500">{v.seq} of {v.of}</span></td>
                <td className="px-4 py-3">{shortDate(v.dueDate, true)}</td>
                <td className="px-4 py-3">{v.ticket ? <Link className="font-medium text-brand-700 hover:underline" to={`/amc/tickets/${v.ticket.id}`}>{v.ticket.code}</Link> : '—'}</td>
                <td className="px-4 py-3 text-slate-600">{v.ticket?.assignedTo?.name ?? '—'}</td>
                <td className="px-4 py-3">
                  {v.ticket ? <Badge color={TICKET_STATUS[v.ticket.status].color}>{v.ticket.status === 'CLOSED' ? `Done ${shortDate(v.ticket.closedAt)}` : TICKET_STATUS[v.ticket.status].label}</Badge>
                    : v.skipped ? <span className="text-xs" title="Fell due before the AMC was added, or after it ended or was cancelled">Skipped</span>
                    : <span className="text-xs text-slate-500">Ticket raised {meta?.rules.visitLeadDays ?? 7} days before it's due</span>}
                </td>
              </tr>
            ))}
          </Table>
        </div>
      )}
      {c.otherTickets.length > 0 && (
        <div>
          <h2 className="mb-2 font-medium">Other tickets under this AMC</h2>
          <Table head={['Ticket', 'Summary', 'Raised', 'Status']}>
            {c.otherTickets.map((t) => (
              <tr key={t.id}><td className="px-4 py-3"><Link className="font-medium text-brand-700 hover:underline" to={`/amc/tickets/${t.id}`}>{t.code}</Link>{t.isComplaint && <span className="ml-1 text-xs text-amber-700">complaint</span>}</td><td className="px-4 py-3">{t.summary}</td><td className="px-4 py-3 text-slate-600">{shortDate(t.createdAt, true)}</td><td className="px-4 py-3"><Badge color={TICKET_STATUS[t.status].color}>{TICKET_STATUS[t.status].label}</Badge></td></tr>
            ))}
          </Table>
        </div>
      )}
      {modal === 'renew' && <RenewModal c={c} onClose={() => setModal(null)} />}
      {modal === 'cancel' && <CancelAmcModal c={c} onClose={() => setModal(null)} />}
    </div>
  );
}

function RenewModal({ c, onClose }: { c: ContractDetail; onClose: () => void }) {
  const { data: meta } = useAmcMeta();
  const nav = useNavigate();
  const toast = useToast();
  const refresh = useAmcRefresh();
  const nextDay = (d: string) => { const x = new Date(d.slice(0, 10) + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
  const [packageId, setPackageId] = useState(meta?.packages.some((p) => p.name === c.packageName) ? meta.packages.find((p) => p.name === c.packageName)!.id : '');
  const [startDate, setStartDate] = useState(c.status === 'ACTIVE' && c.endDate ? nextDay(c.endDate) : todayKey());
  const [notes, setNotes] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ id: string; code: string }>(`/amc/contracts/${c.id}/renew`, { packageId, startDate, notes: notes || null }),
    onSuccess: (r) => { refresh(); toast('ok', `Renewed as ${r.code}`); onClose(); nav(`/amc/contracts/${r.id}`); },
  });
  return (
    <Modal open title={`Renew ${c.code}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!packageId || !startDate} loading={save.isPending} onClick={() => save.mutate()}>Renew</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-500">{c.status === 'ACTIVE' ? `The new term carries on from ${shortDate(c.endDate, true)}.` : 'This AMC has lapsed, so the renewal starts today unless you pick another date.'}</p>
        <Field label="Package"><Select autoFocus value={packageId} onChange={(e) => setPackageId(e.target.value)}><option value="">Choose a package…</option>{meta?.packages.map((p) => <option key={p.id} value={p.id}>{p.name} · {termText(p.termMonths)}{p.price != null ? ` · ${rupees(p.price)}` : ''}</option>)}</Select></Field>
        <Field label="Start date"><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
        <Field label="Notes (optional)"><textarea rows={2} maxLength={500} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

function CancelAmcModal({ c, onClose }: { c: ContractDetail; onClose: () => void }) {
  const toast = useToast();
  const refresh = useAmcRefresh();
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => post<{ ticketsCancelled: number }>(`/amc/contracts/${c.id}/cancel`, { reason }),
    onSuccess: (r) => { refresh(); toast('ok', r.ticketsCancelled ? `Cancelled, with ${r.ticketsCancelled} visit ticket${r.ticketsCancelled > 1 ? 's' : ''} not yet started` : 'Cancelled'); onClose(); },
  });
  return (
    <Modal open title={`Cancel ${c.code}?`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant="danger" disabled={reason.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>Cancel AMC</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">No more visits are raised. Visit tickets nobody has started are cancelled; work already in progress stays open.</p>
        <Field label="Why?"><textarea autoFocus rows={3} maxLength={500} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorText error={save.error} />
      </div>
    </Modal>
  );
}

interface SiteRow {
  id: string; code: string; name: string; phone: string; city: string | null; capacityKw: number | null; completedAt: string | null; salesExec: string | null; openTickets: number;
  amc: { id: string; code: string; status: AmcStatus; startDate: string | null; endDate: string | null; packageName: string } | null; coveredUntil: string | null; state: keyof typeof SITE_STATE;
}

/** Completed projects and whether each has an AMC: the after-sales team's book of sites. */
export function CompletedProjectsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'all';
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [add, setAdd] = useState<SiteRef | null>(null);
  const { data: meta } = useAmcMeta();
  const qs = new URLSearchParams({ tab, ...(dq && { q: dq }) });
  const { data, isLoading } = useQuery({ queryKey: ['amc-projects', qs.toString()], queryFn: () => get<{ items: SiteRow[]; counts: Record<string, number> }>(`/amc/projects?${qs}`) });
  const tabs: [string, string][] = [['all', 'All'], ['none', 'No AMC'], ['active', 'AMC active'], ['expiring', 'Expiring soon'], ['expired', 'AMC expired']];
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Completed projects" subtitle="Every installed site and its maintenance cover. Sites without an AMC are the ones to call." />
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-slate-200">
        {tabs.map(([k, l]) => {
          const n = data?.counts[k];
          return <button key={k} onClick={() => setParams(k === 'all' ? {} : { tab: k })} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}{n !== undefined && <span className={cx('ml-1.5 rounded-full px-1.5 text-xs', k === 'expiring' || k === 'none' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')}>{n}</span>}</button>;
        })}
      </div>
      <div className="mb-4 relative w-72"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Customer, phone, site or city" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
      {isLoading ? <Spinner /> : !data?.items.length ? <Card className="p-10 text-center text-sm text-slate-500">{tab === 'all' ? 'No completed projects yet.' : 'No sites here.'}</Card> : (
        <Table head={['Site', 'Completed', 'Sold by', 'AMC', 'Open tickets', '']}>
          {data.items.map((s) => (
            <tr key={s.id} className="hover:bg-slate-50">
              <td className="px-4 py-3"><Link to={`/ops/projects/${s.id}`} className="font-medium hover:text-brand-700">{s.name}</Link><div className="text-xs text-slate-500">{[s.code, s.city, s.phone, s.capacityKw ? `${s.capacityKw} kW` : null].filter(Boolean).join(' · ')}</div></td>
              <td className="px-4 py-3 text-slate-600">{shortDate(s.completedAt, true)}</td>
              <td className="px-4 py-3 text-slate-600">{s.salesExec ?? '—'}</td>
              <td className="px-4 py-3"><Badge color={SITE_STATE[s.state].color}>{SITE_STATE[s.state].label}</Badge>{s.amc && <div className="mt-1 text-xs text-slate-500"><Link className="hover:underline" to={`/amc/contracts/${s.amc.id}`}>{s.amc.code}</Link> · {s.state === 'expired' ? `ended ${shortDate(s.amc.endDate, true)}` : `until ${shortDate(s.coveredUntil, true)}`}</div>}</td>
              <td className="px-4 py-3 tabular-nums text-slate-600">{s.openTickets || '—'}</td>
              <td className="px-4 py-3 text-right">{meta?.can.manage && (s.state === 'none' || s.state === 'expired') && <Button variant="secondary" onClick={() => setAdd({ id: s.id, code: s.code, name: s.name, phone: s.phone, city: s.city, status: 'COMPLETED', amcs: [] })}><Plus className="size-4" /> Add AMC</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {add && <AddAmcModal site={add} onClose={() => setAdd(null)} />}
    </div>
  );
}
