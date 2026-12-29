import { Fragment, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Check, PackageCheck, Pencil, Plus, Search, Send, Trash2, X } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, cx, fmtDate, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { SerialBox, serialsOk, splitSerials } from '../../components/serials';
import { useCan } from '../../lib/auth';
import { downloadCsv, INDIAN_STATES, rupees, shortDate, todayKey } from '../../lib/ops';
import { FLOW_TYPE, PO_STATUS, qty, useInvMeta, VENDOR_CATEGORIES, type FlowType, type PoStatus } from '../../lib/inv';

interface PoRow {
  id: string; number: string; status: PoStatus; vendor: { id: string; name: string }; warehouse: { name: string }; createdBy: { name: string } | null;
  orderedOn: string | null; expectedOn: string | null; total: number; createdAt: string; overdue: boolean; ordered: number; received: number;
  flowType: FlowType; project: { id: string; code: string; name: string } | null;
}
interface PoList { items: PoRow[]; counts: Partial<Record<PoStatus | 'overdue', number>>; can: { create: boolean; approve: boolean; receive: boolean } }

const TABS: [string, string][] = [['open', 'Open'], ['PENDING_APPROVAL', 'Waiting approval'], ['ORDERED', 'Ordered'], ['PARTIAL', 'Partly received'], ['overdue', 'Overdue'], ['RECEIVED', 'Received'], ['DRAFT', 'Drafts'], ['all', 'All']];

export function PosPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || 'open';
  const [q, setQ] = useState('');
  const [vendorId, setVendorId] = useState('');
  const { data: meta } = useInvMeta();
  const qs = new URLSearchParams({ status, ...(q.trim() && { q: q.trim() }), ...(vendorId && { vendorId }) });
  const { data, isLoading } = useQuery({ queryKey: ['inv-pos', qs.toString()], queryFn: () => get<PoList>(`/inv/pos?${qs}`) });
  const c = data?.counts ?? {};
  const count = (k: string) => k === 'open' ? (c.PENDING_APPROVAL ?? 0) + (c.ORDERED ?? 0) + (c.PARTIAL ?? 0) : k === 'all' ? undefined : c[k as PoStatus];
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Purchase orders" subtitle={`Orders above ${meta?.poApprovalAbove != null ? rupees(meta.poApprovalAbove) : 'the limit'} need approval before they go to the vendor.`}
        actions={<>
          {data && data.items.length > 0 && <Button variant="secondary" onClick={() => downloadCsv(`purchase-orders-${todayKey()}.csv`, ['Number', 'Vendor', 'Warehouse', 'Status', 'Ordered on', 'Expected', 'Total', 'Units ordered', 'Units received', 'Raised by'], data.items.map((p) => [p.number, p.vendor.name, p.warehouse.name, PO_STATUS[p.status].label, p.orderedOn?.slice(0, 10), p.expectedOn?.slice(0, 10), p.total, p.ordered, p.received, p.createdBy?.name]))}>Export</Button>}
          {data?.can.create && <Link to="/inv/pos/new"><Button><Plus className="size-4" /> New order</Button></Link>}
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-slate-200">
        {TABS.map(([k, l]) => {
          const n = count(k);
          return (
            <button key={k} onClick={() => setParams(k === 'open' ? {} : { status: k })} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', status === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
              {l}{!!n && <span className={cx('ml-1.5 rounded-full px-1.5 text-xs', k === 'overdue' || k === 'PENDING_APPROVAL' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')}>{n}</span>}
            </button>
          );
        })}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="PO number or vendor" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
        <div className="w-52"><Select aria-label="Vendor" value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">All vendors</option>{meta?.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></div>
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['Order', 'Vendor', 'Deliver to', 'Expected', 'Received', 'Total', 'Status']} empty={!data?.items.length}>
          {data?.items.map((p) => (
            <tr key={p.id} className="hover:bg-slate-50">
              <td className="px-4 py-3"><Link to={`/inv/pos/${p.id}`} className="font-medium hover:text-brand-700">{p.number}</Link><div className="text-xs text-slate-500">{shortDate(p.createdAt)} · {p.createdBy?.name ?? '—'}</div></td>
              <td className="px-4 py-3">{p.vendor.name}{p.flowType !== 'standard' && <div className="text-xs text-brand-700">{FLOW_TYPE[p.flowType].label}</div>}</td>
              <td className="px-4 py-3 text-slate-600">{p.flowType === 'direct_site' && p.project ? <>Site: {p.project.code}<div className="text-xs text-slate-500">{p.project.name}</div></> : p.warehouse.name}</td>
              <td className={cx('px-4 py-3', p.overdue && 'font-medium text-red-600')}>{shortDate(p.expectedOn)}{p.overdue && ' · late'}</td>
              <td className="px-4 py-3 tabular-nums text-slate-600">{qty(p.received)} / {qty(p.ordered)}</td>
              <td className="px-4 py-3 font-medium tabular-nums">{rupees(p.total)}</td>
              <td className="px-4 py-3"><Badge color={PO_STATUS[p.status].color}>{PO_STATUS[p.status].label}</Badge></td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

interface PoDetail extends Omit<PoRow, 'vendor' | 'warehouse' | 'project'> {
  vendor: { id: string; name: string; phone: string | null; email: string | null; gstin: string | null; address: string | null };
  project: { id: string; code: string; name: string; city: string | null } | null;
  warehouse: { id: string; name: string };
  notes: string | null; subtotal: number; tax: number; decidedBy: { name: string } | null; decidedAt: string | null; decisionNote: string | null; createdById: string | null;
  lines: { id: string; itemId: string; qty: number; rate: number; taxRate: number; received: number; item: { id: string; sku: string; name: string; unit: string; serialTracked: boolean } }[];
  receipts: { id: string; qty: number; reference: string | null; note: string | null; createdAt: string; item: { name: string; unit: string }; user: { name: string } | null }[];
  approvalAbove: number | null;
  can: { edit: boolean; decide: boolean; receive: boolean; cancel: boolean; close: boolean };
}

export function PoDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [modal, setModal] = useState<'receive' | 'reject' | 'cancel' | 'close' | null>(null);
  const { data: po, isLoading } = useQuery({ queryKey: ['inv-po', id], queryFn: () => get<PoDetail>(`/inv/pos/${id}`) });
  const refresh = () => ['inv-po', 'inv-pos', 'inv-items', 'inv-dashboard', 'inv-demand', 'inv-ledger'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const submit = useMutation({ mutationFn: () => post<{ status: PoStatus }>(`/inv/pos/${id}/submit`), onSuccess: (r) => { refresh(); toast('ok', r.status === 'ORDERED' ? 'Order placed' : 'Sent for approval'); }, onError: (e) => toast('err', e.message) });
  const approve = useMutation({ mutationFn: () => post(`/inv/pos/${id}/decide`, { approve: true }), onSuccess: () => { refresh(); toast('ok', 'Approved'); }, onError: (e) => toast('err', e.message) });
  if (isLoading || !po) return <Spinner />;
  const s = PO_STATUS[po.status];
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to="/inv/pos" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Purchase orders</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3"><h1 className="text-2xl font-semibold">{po.number}</h1><Badge color={s.color}>{s.label}</Badge>{po.overdue && <Badge color="red">Overdue</Badge>}</div>
          <p className="mt-1 text-sm text-slate-500">{po.vendor.name} → {po.flowType === 'direct_site' && po.project ? <>site of <Link to={`/ops/projects/${po.project.id}`} className="underline">{po.project.code} {po.project.name}</Link></> : po.warehouse.name}{po.flowType !== 'standard' && <> · {FLOW_TYPE[po.flowType].label}</>}{po.flowType === 'structure' && po.project && <> for {po.project.code}</>} · raised {fmtDate(po.createdAt)} by {po.createdBy?.name ?? '—'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {po.can.edit && <Link to={`/inv/pos/${po.id}/edit`}><Button variant="secondary"><Pencil className="size-4" /> Edit</Button></Link>}
          {po.can.edit && po.status === 'DRAFT' && <Button loading={submit.isPending} onClick={() => submit.mutate()}><Send className="size-4" /> Place order</Button>}
          {po.can.decide && <><Button variant="secondary" onClick={() => setModal('reject')}><X className="size-4" /> Reject</Button><Button loading={approve.isPending} onClick={() => approve.mutate()}><Check className="size-4" /> Approve</Button></>}
          {po.can.receive && <Button onClick={() => setModal('receive')}><PackageCheck className="size-4" /> Receive goods</Button>}
          {po.can.close && <Button variant="secondary" onClick={() => setModal('close')}>Close short</Button>}
          {po.can.cancel && <Button variant="secondary" onClick={() => setModal('cancel')}><Trash2 className="size-4" /> Cancel</Button>}
        </div>
      </div>

      {po.status === 'PENDING_APPROVAL' && !po.can.decide && <Card className="flex items-center gap-2 border-amber-200 bg-amber-50 p-3 text-sm text-amber-800"><AlertTriangle className="size-4" /> Over {po.approvalAbove != null ? rupees(po.approvalAbove) : 'the limit'}, so someone with approval rights (not the person who raised it) must approve it.</Card>}
      {po.decisionNote && <Card className={cx('p-3 text-sm', po.status === 'REJECTED' ? 'border-red-200 bg-red-50 text-red-800' : 'text-slate-700')}>{po.status === 'REJECTED' ? 'Rejected' : po.decidedBy ? 'Note' : 'Note'}{po.decidedBy && ` by ${po.decidedBy.name}`}: {po.decisionNote}</Card>}

      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="p-4"><div className="text-xs text-slate-500">Ordered on</div><div className="mt-1 font-medium">{shortDate(po.orderedOn, true)}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Expected</div><div className={cx('mt-1 font-medium', po.overdue && 'text-red-600')}>{shortDate(po.expectedOn, true)}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Vendor</div><div className="mt-1 font-medium">{po.vendor.name}</div><div className="text-xs text-slate-500">{[po.vendor.phone, po.vendor.gstin && `GSTIN ${po.vendor.gstin}`].filter(Boolean).join(' · ')}</div></Card>
        <Card className="p-4"><div className="text-xs text-slate-500">Total</div><div className="mt-1 text-lg font-semibold tabular-nums">{rupees(po.total)}</div><div className="text-xs text-slate-500">{rupees(po.subtotal)} + {rupees(po.tax)} tax</div></Card>
      </div>

      <Table head={['Item', 'Ordered', 'Rate', 'Tax', 'Amount', 'Received']}>
        {po.lines.map((l) => (
          <tr key={l.id}>
            <td className="px-4 py-3"><Link to={`/inv/items/${l.item.id}`} className="font-medium hover:text-brand-700">{l.item.name}</Link><div className="text-xs text-slate-500">{l.item.sku}</div></td>
            <td className="px-4 py-3 tabular-nums">{qty(l.qty)} {l.item.unit}</td>
            <td className="px-4 py-3 tabular-nums">{rupees(l.rate)}</td>
            <td className="px-4 py-3 tabular-nums">{l.taxRate}%</td>
            <td className="px-4 py-3 tabular-nums">{rupees(l.qty * l.rate * (1 + l.taxRate / 100))}</td>
            <td className={cx('px-4 py-3 tabular-nums', l.received >= l.qty ? 'text-emerald-700' : l.received > 0 && 'text-amber-700')}>{qty(l.received)} / {qty(l.qty)}</td>
          </tr>
        ))}
      </Table>
      {po.notes && <Card className="p-4 text-sm"><div className="mb-1 text-xs text-slate-500">Notes</div>{po.notes}</Card>}

      {po.receipts.length > 0 && (
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Goods received</h2>
          <ul className="divide-y divide-slate-100 text-sm">{po.receipts.map((r) => (
            <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2"><span>{qty(r.qty)} {r.item.unit} {r.item.name}{r.reference && <span className="text-slate-500"> · {r.reference}</span>}</span><span className="text-xs text-slate-500">{fmtDate(r.createdAt)} · {r.user?.name}</span></li>
          ))}</ul>
        </Card>
      )}

      {modal === 'receive' && <ReceiveModal po={po} onClose={() => setModal(null)} onDone={refresh} />}
      {(modal === 'reject' || modal === 'cancel' || modal === 'close') && <ReasonModal po={po} kind={modal} onClose={() => setModal(null)} onDone={refresh} />}
    </div>
  );
}

function ReceiveModal({ po, onClose, onDone }: { po: PoDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const open = po.lines.filter((l) => l.received < l.qty);
  const [got, setGot] = useState<Record<string, string>>(Object.fromEntries(open.map((l) => [l.id, String(Math.round((l.qty - l.received) * 1000) / 1000)])));
  const [reference, setReference] = useState('');
  const [serials, setSerials] = useState<Record<string, string>>({});
  const serialsReady = open.every((l) => !l.item.serialTracked || !(Number(got[l.id]) > 0) || serialsOk(serials[l.id] ?? '', Number(got[l.id])));
  const save = useMutation({
    mutationFn: () => post<{ status: PoStatus }>(`/inv/pos/${po.id}/receive`, { lines: open.map((l) => ({ lineId: l.id, qty: Number(got[l.id]) || 0, ...(l.item.serialTracked && { serials: splitSerials(serials[l.id] ?? '') }) })), reference: reference || undefined }),
    onSuccess: (r) => { onDone(); toast('ok', r.status === 'RECEIVED' ? 'All goods received' : 'Received; the rest is still due'); onClose(); },
  });
  return (
    <Modal open title={`Receive goods: ${po.number}`} onClose={onClose} wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!open.some((l) => Number(got[l.id]) > 0) || !serialsReady} onClick={() => save.mutate()}>{po.flowType === 'direct_site' ? 'Delivered at site' : 'Add to stock'}</Button></>}>
      <p className="text-sm text-slate-500">{po.flowType === 'direct_site' && po.project
        ? <>Enter what the vendor delivered at the site of {po.project.code} {po.project.name}. It is booked through {po.warehouse.name} and straight onto the project's materials.</>
        : <>Enter what actually arrived at {po.warehouse.name}. Projects waiting for these items get their share right away.</>}</p>
      <table className="w-full text-sm">
        <thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="pb-2 text-right font-medium">Still due</th><th className="w-32 pb-2 text-right font-medium">Arrived now</th></tr></thead>
        <tbody>{open.map((l) => (
          <Fragment key={l.id}>
            <tr className="border-t border-slate-100">
              <td className="py-2">{l.item.name}{l.item.serialTracked && <div className="text-xs text-brand-700">Serial numbers needed</div>}</td>
              <td className="py-2 text-right tabular-nums">{qty(l.qty - l.received)} {l.item.unit}</td>
              <td className="py-2 pl-3"><Input type="number" min={0} step={l.item.serialTracked ? 1 : undefined} aria-label={`${l.item.name} arrived`} value={got[l.id]} onChange={(e) => setGot({ ...got, [l.id]: e.target.value })} className="text-right" /></td>
            </tr>
            {l.item.serialTracked && Number(got[l.id]) > 0 && (
              <tr><td colSpan={3} className="pb-3"><SerialBox label={`${l.item.name} serial numbers`} need={Number(got[l.id])} value={serials[l.id] ?? ''} onChange={(v) => setSerials({ ...serials, [l.id]: v })} /></td></tr>
            )}
          </Fragment>
        ))}</tbody>
      </table>
      <Field label="Vendor invoice / challan no."><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function ReasonModal({ po, kind, onClose, onDone }: { po: PoDetail; kind: 'reject' | 'cancel' | 'close'; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const t = { reject: ['Reject order', 'Reject', 'The person who raised it is told why.'], cancel: ['Cancel order', 'Cancel order', 'Nothing has been received, so the order simply stops.'], close: ['Close short', 'Close order', 'Stop waiting for the rest; the order counts as received with what came.'] }[kind];
  const save = useMutation({
    mutationFn: () => kind === 'reject' ? post(`/inv/pos/${po.id}/decide`, { approve: false, note: reason }) : post(`/inv/pos/${po.id}/close`, { action: kind, reason }),
    onSuccess: () => { onDone(); toast('ok', 'Done'); onClose(); },
  });
  return (
    <Modal open title={`${t[0]}: ${po.number}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Back</Button><Button variant="danger" loading={save.isPending} disabled={reason.trim().length < 3} onClick={() => save.mutate()}>{t[1]}</Button></>}>
      <p className="text-sm text-slate-500">{t[2]}</p>
      <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

type Line = { itemId: string; qty: string; rate: string; taxRate: string };

/** New order, or editing a draft / rejected one. Demand planning can pre-fill it (?items=id:qty,id:qty). */
export function PoFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const can = useCan();
  const { data: meta } = useInvMeta();
  const { data: po } = useQuery({ queryKey: ['inv-po', id], queryFn: () => get<PoDetail>(`/inv/pos/${id}`), enabled: !!id });
  const [h, setH] = useState<{ vendorId: string; warehouseId: string; expectedOn: string; notes: string; flowType: FlowType; projectId: string } | null>(null);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [adding, setAdding] = useState(false);

  const head = h ?? (po ? { vendorId: po.vendor.id, warehouseId: po.warehouse.id, expectedOn: po.expectedOn?.slice(0, 10) ?? '', notes: po.notes ?? '', flowType: po.flowType, projectId: po.project?.id ?? '' }
    : { vendorId: '', warehouseId: params.get('warehouseId') || meta?.warehouses.find((w) => w.isDefault)?.id || '', expectedOn: '', notes: '', flowType: (params.get('flow') as FlowType) || 'standard', projectId: params.get('projectId') || '' });
  const prefill = useMemo<Line[]>(() => (params.get('items') ?? '').split(',').filter(Boolean).map((p) => {
    const [itemId, n] = p.split(':');
    const it = meta?.items.find((i) => i.id === itemId);
    return { itemId, qty: n ?? '1', rate: it?.avgCost ? String(it.avgCost) : '', taxRate: it?.gstRate != null ? String(it.gstRate) : '18' };
  }), [params, meta]);
  const rows = lines ?? (po ? po.lines.map((l) => ({ itemId: l.itemId, qty: String(l.qty), rate: String(l.rate), taxRate: String(l.taxRate) })) : prefill.length ? prefill : [{ itemId: '', qty: '', rate: '', taxRate: '18' }]);
  const setRow = (i: number, patchRow: Partial<Line>) => setLines(rows.map((r, j) => (j === i ? { ...r, ...patchRow } : r)));
  const sub = rows.reduce((a, r) => a + (Number(r.qty) || 0) * (Number(r.rate) || 0), 0);
  const tax = rows.reduce((a, r) => a + ((Number(r.qty) || 0) * (Number(r.rate) || 0) * (Number(r.taxRate) || 0)) / 100, 0);
  const total = sub + tax;
  const needsApproval = meta?.poApprovalAbove != null && total > meta.poApprovalAbove;

  const save = useMutation({
    mutationFn: (submit: boolean) => {
      const body = { ...head, projectId: head.flowType === 'standard' ? null : head.projectId || null, expectedOn: head.expectedOn || null, notes: head.notes || null, submit, lines: rows.filter((r) => r.itemId).map((r) => ({ itemId: r.itemId, qty: Number(r.qty), rate: Number(r.rate) || 0, taxRate: Number(r.taxRate) || 0 })) };
      return id ? patch<{ id: string }>(`/inv/pos/${id}`, body) : post<{ id: string }>('/inv/pos', body);
    },
    onSuccess: (r, submit) => {
      ['inv-pos', 'inv-po', 'inv-demand'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast('ok', submit ? (needsApproval ? 'Sent for approval' : 'Order placed') : 'Draft saved');
      nav(`/inv/pos/${r.id}`);
    },
  });
  if (!meta || (id && !po)) return <Spinner />;
  const ok = head.vendorId && head.warehouseId && (head.flowType !== 'direct_site' || head.projectId) && rows.some((r) => r.itemId) && rows.every((r) => !r.itemId || Number(r.qty) > 0);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to={id ? `/inv/pos/${id}` : '/inv/pos'} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Back</Link>
      <PageHeader title={id ? `Edit ${po?.number}` : 'New purchase order'} />
      <Card className="grid gap-4 p-5 sm:grid-cols-3">
        <Field label="Vendor">
          <div className="flex gap-2">
            <Select value={head.vendorId} onChange={(e) => setH({ ...head, vendorId: e.target.value })}><option value="">Pick a vendor</option>{meta.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select>
            <Button variant="secondary" onClick={() => setAdding(true)} aria-label="New vendor"><Plus className="size-4" /></Button>
          </div>
        </Field>
        <Field label="Flow" hint={FLOW_TYPE[head.flowType].hint}>
          <Select value={head.flowType} onChange={(e) => setH({ ...head, flowType: e.target.value as FlowType })}>{Object.entries(FLOW_TYPE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
        </Field>
        <Field label="Expected by"><Input type="date" value={head.expectedOn} onChange={(e) => setH({ ...head, expectedOn: e.target.value })} /></Field>
        {head.flowType !== 'standard' && (
          <Field label={head.flowType === 'direct_site' ? 'Site (project)' : 'For project (optional)'}>
            <Select value={head.projectId} onChange={(e) => setH({ ...head, projectId: e.target.value })}>
              <option value="">{head.flowType === 'direct_site' ? 'Pick the project' : 'Not for one project'}</option>
              {meta.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}{p.city ? `, ${p.city}` : ''}</option>)}
            </Select>
          </Field>
        )}
        <Field label={head.flowType === 'direct_site' ? 'Booked through' : 'Deliver to'} hint={head.flowType === 'direct_site' ? 'The warehouse whose books it passes through.' : undefined}>
          <Select value={head.warehouseId} onChange={(e) => setH({ ...head, warehouseId: e.target.value })}>{meta.warehouses.filter((w) => w.active && (w.kind ?? 'warehouse') === 'warehouse').map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
        </Field>
      </Card>

      <Card className="overflow-x-auto p-5">
        <table className="w-full text-sm">
          <thead className="text-xs text-slate-500"><tr><th className="pb-2 text-left font-medium">Item</th><th className="w-28 pb-2 text-left font-medium">Qty</th><th className="w-32 pb-2 text-left font-medium">Rate (₹)</th><th className="w-24 pb-2 text-left font-medium">Tax %</th><th className="w-32 pb-2 text-right font-medium">Amount</th><th className="w-10" /></tr></thead>
          <tbody>{rows.map((r, i) => {
            const it = meta.items.find((x) => x.id === r.itemId);
            return (
              <tr key={i} className="border-t border-slate-100">
                <td className="py-2 pr-2"><Select aria-label="Item" value={r.itemId} onChange={(e) => { const x = meta.items.find((y) => y.id === e.target.value); setRow(i, { itemId: e.target.value, ...(x?.avgCost && !r.rate && { rate: String(x.avgCost) }), ...(x?.gstRate != null && { taxRate: String(x.gstRate) }), ...(x?.minOrderQty && (Number(r.qty) || 0) < x.minOrderQty && { qty: String(x.minOrderQty) }) }); }}><option value="">Pick an item</option>{meta.items.filter((x) => x.status !== 'DISCONTINUED').map((x) => <option key={x.id} value={x.id} disabled={rows.some((y, j) => j !== i && y.itemId === x.id)}>{x.name} ({x.sku})</option>)}</Select></td>
                <td className="py-2 pr-2"><Input type="number" min={0} aria-label="Quantity" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} placeholder={it?.unit} />{it?.minOrderQty && r.qty !== '' && Number(r.qty) < it.minOrderQty && <div className="mt-0.5 text-xs text-amber-700">Vendor minimum {qty(it.minOrderQty)}</div>}</td>
                <td className="py-2 pr-2"><Input type="number" min={0} aria-label="Rate" value={r.rate} onChange={(e) => setRow(i, { rate: e.target.value })} /></td>
                <td className="py-2 pr-2"><Input type="number" min={0} max={100} aria-label="Tax rate" value={r.taxRate} onChange={(e) => setRow(i, { taxRate: e.target.value })} /></td>
                <td className="py-2 text-right tabular-nums">{rupees((Number(r.qty) || 0) * (Number(r.rate) || 0) * (1 + (Number(r.taxRate) || 0) / 100))}</td>
                <td className="py-2 text-right"><button onClick={() => setLines(rows.length > 1 ? rows.filter((_, j) => j !== i) : [{ itemId: '', qty: '', rate: '', taxRate: '18' }])} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" aria-label="Remove line"><Trash2 className="size-4" /></button></td>
              </tr>
            );
          })}</tbody>
        </table>
        <Button variant="secondary" className="mt-3" onClick={() => setLines([...rows, { itemId: '', qty: '', rate: '', taxRate: '18' }])}><Plus className="size-4" /> Add line</Button>
        <div className="mt-4 flex flex-col items-end gap-1 text-sm">
          <div className="flex w-64 justify-between"><span className="text-slate-500">Subtotal</span><span className="tabular-nums">{rupees(sub)}</span></div>
          <div className="flex w-64 justify-between"><span className="text-slate-500">Tax</span><span className="tabular-nums">{rupees(tax)}</span></div>
          <div className="flex w-64 justify-between text-base font-semibold"><span>Total</span><span className="tabular-nums">{rupees(total)}</span></div>
        </div>
      </Card>
      <Field label="Notes for the vendor"><Input value={head.notes} onChange={(e) => setH({ ...head, notes: e.target.value })} /></Field>
      {needsApproval && <p className="flex items-center gap-2 text-sm text-amber-700"><AlertTriangle className="size-4" /> Over {rupees(meta.poApprovalAbove!)}: placing it sends it for approval first.</p>}
      <ErrorText error={save.error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={!ok} loading={save.isPending && save.variables === false} onClick={() => save.mutate(false)}>Save draft</Button>
        <Button disabled={!ok} loading={save.isPending && save.variables === true} onClick={() => save.mutate(true)}><Send className="size-4" /> {needsApproval ? 'Send for approval' : 'Place order'}</Button>
      </div>
      {adding && can('items.manage', 'po.create') && <VendorModal vendor={null} onClose={() => setAdding(false)} onSaved={(v) => setH({ ...head, vendorId: v })} />}
    </div>
  );
}

export interface Vendor {
  id: string; name: string; contactName: string | null; phone: string | null; email: string | null; gstin: string | null; address: string | null; notes: string | null; active: boolean;
  gstCategory: string | null; pan: string | null; tdsCategory: string | null; companyType: string | null; categories: string[]; city: string | null; state: string | null; rating: number | null;
  blacklisted: boolean; blacklistReason: string | null;
  orders: number; purchased: number; lastOrder: string | null; openOrders: number;
}

const Stars = ({ n }: { n: number | null }) => (n ? <span className="text-amber-500" title={`Quality ${n} of 5`}>{'★'.repeat(n)}<span className="text-slate-300">{'★'.repeat(5 - n)}</span></span> : <span className="text-slate-400">—</span>);

export function VendorsPage() {
  const can = useCan();
  const [editing, setEditing] = useState<Vendor | 'new' | null>(null);
  const [banning, setBanning] = useState<Vendor | null>(null);
  const [q, setQ] = useState('');
  const [showBlack, setShowBlack] = useState(false);
  const [cat, setCat] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['inv-vendors'], queryFn: () => get<Vendor[]>('/inv/vendors') });
  const rows = data?.filter((v) => (showBlack || !v.blacklisted) && (!cat || v.categories.includes(cat)) && (!q.trim() || [v.name, v.contactName, v.phone, v.gstin, v.city, v.companyType].some((x) => x?.toLowerCase().includes(q.trim().toLowerCase()))));
  const blackCount = data?.filter((v) => v.blacklisted).length ?? 0;
  const manage = can('items.manage', 'po.create');
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Vendors" subtitle="Who you buy from, what they supply and how good they are."
        actions={manage && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New vendor</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" /><Input placeholder="Name, city, phone or GSTIN" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
        <div className="w-48"><Select aria-label="Supplies" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Supplies anything</option>{VENDOR_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></div>
        {blackCount > 0 && <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showBlack} onChange={(e) => setShowBlack(e.target.checked)} /> Show blacklisted ({blackCount})</label>}
      </div>
      {isLoading ? <Spinner /> : (
        <Table head={['Vendor', 'Supplies', 'Contact', 'GST', 'Quality', 'Orders', 'Purchased', '']} empty={!rows?.length}>
          {rows?.map((v) => (
            <tr key={v.id} className={cx('hover:bg-slate-50', (!v.active || v.blacklisted) && 'text-slate-400')}>
              <td className="px-4 py-3">
                <Link to={`/inv/pos?status=all`} className="font-medium">{v.name}</Link>
                {!v.active && <span className="ml-2"><Badge>Inactive</Badge></span>}
                {v.blacklisted && <span className="ml-2"><Badge color="red">Blacklisted</Badge></span>}
                <div className="text-xs text-slate-500">{[v.companyType, v.city].filter(Boolean).join(' · ')}</div>
                {v.blacklisted && v.blacklistReason && <div className="text-xs text-red-700">{v.blacklistReason}</div>}
                {v.openOrders > 0 && <div className="text-xs text-amber-700">{v.openOrders} open</div>}
              </td>
              <td className="px-4 py-3 text-xs text-slate-600">{v.categories.join(', ') || '—'}</td>
              <td className="px-4 py-3">{v.contactName ?? '—'}<div className="text-xs text-slate-500">{[v.phone, v.email].filter(Boolean).join(' · ')}</div></td>
              <td className="px-4 py-3"><span className="font-mono text-xs">{v.gstin ?? '—'}</span>{v.gstCategory && <div className="text-xs text-slate-500">{v.gstCategory}</div>}</td>
              <td className="px-4 py-3"><Stars n={v.rating} /></td>
              <td className="px-4 py-3 tabular-nums">{v.orders}</td>
              <td className="px-4 py-3 tabular-nums">{rupees(v.purchased)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                {manage && <button onClick={() => setEditing(v)} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Edit ${v.name}`}><Pencil className="size-4" /></button>}
                {can('items.manage') && <button onClick={() => setBanning(v)} className="ml-1 rounded px-1.5 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-red-700">{v.blacklisted ? 'Remove from blacklist' : 'Blacklist'}</button>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {editing && <VendorModal vendor={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {banning && <BlacklistModal vendor={banning} onClose={() => setBanning(null)} />}
    </div>
  );
}

function BlacklistModal({ vendor, onClose }: { vendor: Vendor; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const lifting = vendor.blacklisted;
  const save = useMutation({
    mutationFn: () => post(`/inv/vendors/${vendor.id}/blacklist`, { blacklisted: !lifting, reason: reason.trim() || undefined }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inv-vendors'] }); qc.invalidateQueries({ queryKey: ['inv-meta'] }); toast('ok', lifting ? 'Removed from the blacklist' : 'Vendor blacklisted'); onClose(); },
  });
  return (
    <Modal open title={lifting ? `Remove ${vendor.name} from the blacklist` : `Blacklist ${vendor.name}`} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={lifting ? 'primary' : 'danger'} loading={save.isPending} disabled={!lifting && reason.trim().length < 3} onClick={() => save.mutate()}>{lifting ? 'Remove' : 'Blacklist'}</Button></>}>
      <p className="text-sm text-slate-600">{lifting ? 'They can be picked on new purchase orders again.' : 'A blacklisted vendor keeps its old orders but cannot be picked on new ones.'}</p>
      {!lifting && <Field label="Why?"><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sent damaged panels twice, no replacement" /></Field>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

function VendorModal({ vendor, onClose, onSaved }: { vendor: Vendor | null; onClose: () => void; onSaved?: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: meta } = useInvMeta();
  const [f, setF] = useState({
    name: vendor?.name ?? '', contactName: vendor?.contactName ?? '', phone: vendor?.phone ?? '', email: vendor?.email ?? '', gstin: vendor?.gstin ?? '', address: vendor?.address ?? '', notes: vendor?.notes ?? '', active: vendor?.active ?? true,
    gstCategory: vendor?.gstCategory ?? '', pan: vendor?.pan ?? '', tdsCategory: vendor?.tdsCategory ?? '', companyType: vendor?.companyType ?? '', city: vendor?.city ?? '', state: vendor?.state ?? '', rating: vendor?.rating ? String(vendor.rating) : '',
  });
  const [cats, setCats] = useState<string[]>(vendor?.categories ?? []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...f, contactName: f.contactName || null, phone: f.phone || null, email: f.email || null, gstin: f.gstin.trim().toUpperCase() || null, address: f.address || null, notes: f.notes || null,
        gstCategory: f.gstCategory || null, pan: f.pan.trim().toUpperCase() || null, tdsCategory: f.tdsCategory || null, companyType: f.companyType || null, city: f.city || null, state: f.state || null,
        rating: f.rating ? Number(f.rating) : null, categories: cats,
      };
      return vendor ? patch<{ id: string }>(`/inv/vendors/${vendor.id}`, body) : post<{ id: string }>('/inv/vendors', body);
    },
    onSuccess: (v) => { qc.invalidateQueries({ queryKey: ['inv-vendors'] }); qc.invalidateQueries({ queryKey: ['inv-meta'] }); toast('ok', 'Vendor saved'); onSaved?.(v.id); onClose(); },
  });
  return (
    <Modal open wide title={vendor ? `Edit ${vendor.name}` : 'New vendor'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name"><Input value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Company type"><Select value={f.companyType} onChange={set('companyType')}><option value="">Not set</option>{meta?.vendorTypes.map((x) => <option key={x}>{x}</option>)}</Select></Field>
      </div>
      <Field label="Supplies" group>
        <div className="flex flex-wrap gap-1.5">
          {VENDOR_CATEGORIES.map((c) => {
            const on = cats.includes(c);
            return <button key={c} type="button" onClick={() => setCats(on ? cats.filter((x) => x !== c) : [...cats, c])} className={cx('rounded-full border px-2.5 py-1 text-xs', on ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50')}>{c}</button>;
          })}
        </div>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Contact person"><Input value={f.contactName} onChange={set('contactName')} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><Input value={f.email} onChange={set('email')} /></Field>
        <Field label="Quality rating"><Select value={f.rating} onChange={set('rating')}><option value="">Not rated</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} of 5</option>)}</Select></Field>
        <Field label="GST category"><Select value={f.gstCategory} onChange={set('gstCategory')}><option value="">Not set</option>{meta?.vendorGstCategories.map((x) => <option key={x}>{x}</option>)}</Select></Field>
        <Field label="GSTIN"><Input value={f.gstin} onChange={set('gstin')} maxLength={15} placeholder="e.g. 32ABCDE1234F1Z5" /></Field>
        <Field label="PAN"><Input value={f.pan} onChange={set('pan')} maxLength={10} placeholder="ABCDE1234F" /></Field>
        <Field label="TDS category" hint="e.g. 194C contractor, 194Q purchase"><Input value={f.tdsCategory} onChange={set('tdsCategory')} /></Field>
        <Field label="City"><Input value={f.city} onChange={set('city')} /></Field>
        <Field label="State"><Input list="vendor-states" value={f.state} onChange={set('state')} /></Field>
      </div>
      <datalist id="vendor-states">{INDIAN_STATES.map((x) => <option key={x} value={x} />)}</datalist>
      <Field label="Address"><Input value={f.address} onChange={set('address')} /></Field>
      <Field label="Notes"><Input value={f.notes} onChange={set('notes')} /></Field>
      {vendor && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active (offered on new orders)</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}
