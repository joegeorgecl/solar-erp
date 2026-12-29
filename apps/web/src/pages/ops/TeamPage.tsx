import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, Pencil, Plus } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, cx, useToast } from '../../components/ui';
import { get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { addDaysKey, downloadCsv, rupees, todayKey } from '../../lib/ops';
import { parseCsv } from '../inv/ImportSkus';

type Score = { done: number; onTime: number; late: number; onTimePct: number | null; avgDaysLate: number; open: number; overdue: number };
interface TeamData {
  from: string; to: string;
  people: (Score & { id: string; name: string; grade: string | null; roles: string[] })[];
  managers: (Score & { id: string; name: string; grade: string | null; active: number; onHold: number; completed: number })[];
  overall: Omit<Score, 'open' | 'overdue'>;
  canGrade: boolean;
}
interface Staff { id: string; name: string; phone: string | null; kind: string; region: { id: string; name: string } | null; regionId: string | null; dailyRate: number | null; notes: string | null; active: boolean }

const pctColor = (p: number | null) => (p == null ? 'text-slate-400' : p >= 90 ? 'text-emerald-700' : p >= 70 ? 'text-amber-700' : 'text-red-600');

/** Operations team: on-time KPIs, grades, field staff and importing projects already under way. */
export default function TeamPage() {
  const can = useCan();
  const [tab, setTab] = useState<'kpi' | 'staff' | 'import'>('kpi');
  const tabs = [['kpi', 'KPIs'], ['staff', 'Field staff'], ...(can('projects.manage') ? [['import', 'Import projects']] : [])] as [typeof tab, string][];
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Team" subtitle="How the team keeps to the plan, the people on site who don't log in, and bringing in running projects." />
      <div className="mb-5 flex gap-1 border-b border-slate-200">
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', tab === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{l}</button>
        ))}
      </div>
      {tab === 'kpi' && <Kpis />}
      {tab === 'staff' && <FieldStaff />}
      {tab === 'import' && <ImportProjects />}
    </div>
  );
}

function Kpis() {
  const [from, setFrom] = useState(addDaysKey(todayKey(), -29));
  const [to, setTo] = useState(todayKey());
  const [grading, setGrading] = useState<{ id: string; name: string; grade: string | null } | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ['ops-team', from, to], queryFn: () => get<TeamData>(`/ops/team?from=${from}&to=${to}`), enabled: !!from && !!to });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-40"><Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field></div>
        <div className="w-40"><Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field></div>
        {data && <p className="pb-2 text-sm text-slate-600">{data.overall.done} steps finished · <span className={pctColor(data.overall.onTimePct)}>{data.overall.onTimePct ?? '—'}{data.overall.onTimePct != null && '%'} on time</span>{data.overall.late > 0 && ` · late ones ${data.overall.avgDaysLate} days late on average`}</p>}
      </div>
      <ErrorText error={error} />
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-6">
          <div>
            <h2 className="mb-2 text-sm font-semibold">By project manager <span className="font-normal text-slate-500">(all steps on their projects)</span></h2>
            <Table head={['Manager', 'Projects', 'Steps done', 'On time', 'Avg days late', 'Open now', 'Overdue now']} empty={!data.managers.length}>
              {data.managers.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3 font-medium">{m.name}{m.grade && <span className="ml-2"><Badge>{m.grade}</Badge></span>}</td>
                  <td className="px-4 py-3 text-xs">{m.active} running{m.onHold > 0 && ` · ${m.onHold} on hold`} · {m.completed} done</td>
                  <td className="px-4 py-3 tabular-nums">{m.done}</td>
                  <td className={cx('px-4 py-3 font-medium tabular-nums', pctColor(m.onTimePct))}>{m.onTimePct != null ? `${m.onTimePct}%` : '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{m.late ? m.avgDaysLate : '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{m.open}</td>
                  <td className={cx('px-4 py-3 tabular-nums', m.overdue > 0 && 'font-medium text-red-600')}>{m.overdue}</td>
                </tr>
              ))}
            </Table>
          </div>
          <div>
            <h2 className="mb-2 text-sm font-semibold">By person <span className="font-normal text-slate-500">(steps given to them)</span></h2>
            <Table head={['Person', 'Grade', 'Steps done', 'On time', 'Late', 'Avg days late', 'Open now', 'Overdue now']} empty={!data.people.length}>
              {data.people.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3"><span className="font-medium">{p.name}</span><div className="text-xs text-slate-500">{p.roles.join(', ')}</div></td>
                  <td className="px-4 py-3">{data.canGrade ? <button onClick={() => setGrading(p)} className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-100">{p.grade ?? <span className="text-slate-400">Set</span>}<Pencil className="size-3 text-slate-400" /></button> : p.grade ?? '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{p.done}</td>
                  <td className={cx('px-4 py-3 font-medium tabular-nums', pctColor(p.onTimePct))}>{p.onTimePct != null ? `${p.onTimePct}%` : '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{p.late}</td>
                  <td className="px-4 py-3 tabular-nums">{p.late ? p.avgDaysLate : '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{p.open}</td>
                  <td className={cx('px-4 py-3 tabular-nums', p.overdue > 0 && 'font-medium text-red-600')}>{p.overdue}</td>
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-xs text-slate-500">On time means finished by the step's due date. Steps with no due date count as done but not in the on-time share.</p>
          </div>
        </div>
      )}
      {grading && <GradeModal u={grading} onClose={() => setGrading(null)} />}
    </>
  );
}

function GradeModal({ u, onClose }: { u: { id: string; name: string; grade: string | null }; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [grade, setGrade] = useState(u.grade ?? '');
  const save = useMutation({ mutationFn: () => patch(`/ops/team/${u.id}/grade`, { grade: grade || null }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['ops-team'] }); toast('ok', 'Grade saved'); onClose(); } });
  return (
    <Modal open title={`Grade: ${u.name}`} onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Grade" hint="Your own scale, e.g. A / B / C, Senior, Trainee."><Input value={grade} onChange={(e) => setGrade(e.target.value)} maxLength={30} autoFocus /></Field>
      <ErrorText error={save.error} />
    </Modal>
  );
}

function FieldStaff() {
  const { data, isLoading } = useQuery({ queryKey: ['ops-field-staff'], queryFn: () => get<{ items: Staff[]; regions: { id: string; name: string }[]; kinds: string[]; canManage: boolean }>('/ops/field-staff') });
  const [editing, setEditing] = useState<Staff | 'new' | null>(null);
  const [q, setQ] = useState('');
  if (isLoading || !data) return <Spinner />;
  const rows = data.items.filter((s) => !q.trim() || [s.name, s.phone, s.kind, s.region?.name].some((x) => x?.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="w-64"><Input placeholder="Name, phone, kind or region" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {data.canManage && <Button onClick={() => setEditing('new')}><Plus className="size-4" /> Add person</Button>}
      </div>
      <Table head={['Name', 'Kind', 'Phone', 'Region', 'Day rate', '']} empty={!rows.length}>
        {rows.map((s) => (
          <tr key={s.id} className={cx(!s.active && 'text-slate-400')}>
            <td className="px-4 py-3"><span className="font-medium">{s.name}</span>{!s.active && <span className="ml-2"><Badge>Left</Badge></span>}{s.notes && <div className="text-xs text-slate-500">{s.notes}</div>}</td>
            <td className="px-4 py-3">{s.kind}</td>
            <td className="px-4 py-3">{s.phone ?? '—'}</td>
            <td className="px-4 py-3">{s.region?.name ?? '—'}</td>
            <td className="px-4 py-3 tabular-nums">{s.dailyRate != null ? rupees(s.dailyRate) : '—'}</td>
            <td className="px-4 py-3 text-right">{data.canManage && <button onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil className="size-4" /></button>}</td>
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-xs text-slate-500">Helpers, crews and subcontractors who work on sites but don't use the app. Pay them through Claims & payouts.</p>
      {editing && <StaffModal s={editing === 'new' ? null : editing} regions={data.regions} kinds={data.kinds} onClose={() => setEditing(null)} />}
    </>
  );
}

function StaffModal({ s, regions, kinds, onClose }: { s: Staff | null; regions: { id: string; name: string }[]; kinds: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: s?.name ?? '', phone: s?.phone ?? '', kind: s?.kind ?? kinds[0], regionId: s?.regionId ?? '', dailyRate: s?.dailyRate != null ? String(s.dailyRate) : '', notes: s?.notes ?? '', active: s?.active ?? true });
  const save = useMutation({
    mutationFn: () => { const b = { ...f, phone: f.phone || null, regionId: f.regionId || null, dailyRate: f.dailyRate ? Number(f.dailyRate) : null, notes: f.notes || null }; return s ? patch(`/ops/field-staff/${s.id}`, b) : post('/ops/field-staff', b); },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ops-field-staff'] }); toast('ok', 'Saved'); onClose(); },
  });
  return (
    <Modal open title={s ? `Edit ${s.name}` : 'Add field staff'} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={!f.name.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Kind"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{kinds.map((k) => <option key={k}>{k}</option>)}</Select></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Region"><Select value={f.regionId} onChange={(e) => setF({ ...f, regionId: e.target.value })}><option value="">Any</option>{regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <Field label="Day rate (₹)"><Input type="number" min={0} value={f.dailyRate} onChange={(e) => setF({ ...f, dailyRate: e.target.value })} /></Field>
      </div>
      <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="e.g. Works with the Kochi crew; good at structure" /></Field>
      {s && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Still works with us</label>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

const IMPORT_COLUMNS: [string, string][] = [
  ['Customer name', 'name'], ['Phone', 'phone'], ['Address', 'address'], ['City', 'city'], ['District', 'district'], ['System type', 'systemType'],
  ['Capacity (kW)', 'capacityKw'], ['Contract value (₹)', 'value'], ['Start date (YYYY-MM-DD)', 'startDate'], ['KSEB consumer number', 'consumerNumber'],
  ['Project manager (name or email)', 'manager'], ['Steps already done (separate with ;)', 'doneSteps'],
];

function ImportProjects() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: tpl } = useQuery({ queryKey: ['ops-templates'], queryFn: () => get<{ items: { id: string; name: string; isDefault: boolean; active: boolean; steps: { key: string; name: string }[] }[] }>('/ops/templates') });
  const [templateId, setTemplateId] = useState('');
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [fileErr, setFileErr] = useState('');
  const t = tpl?.items.find((x) => x.id === templateId) ?? tpl?.items.find((x) => x.isDefault);
  const check = useMutation({ mutationFn: (dryRun: boolean) => post<{ created: number; ready: number; codes?: string[]; problems: { row: number; message: string }[] }>('/ops/projects/import', { templateId: t?.id, rows, dryRun }) });
  const read = async (file: File) => {
    setFileErr(''); check.reset();
    const all = parseCsv(await file.text());
    if (all.length < 2) { setFileErr('The file needs a heading row and at least one project'); setRows(null); return; }
    const head = all[0].map((h) => h.trim().toLowerCase());
    const at = (label: string, key: string) => head.findIndex((h) => h === label.toLowerCase() || h === key.toLowerCase());
    const idx = Object.fromEntries(IMPORT_COLUMNS.map(([l, k]) => [k, at(l, k)]));
    const missing = ['name', 'phone', 'value'].filter((k) => idx[k] < 0);
    if (missing.length) { setFileErr(`Missing column: ${missing.map((k) => IMPORT_COLUMNS.find((c) => c[1] === k)![0]).join(', ')}`); setRows(null); return; }
    setRows(all.slice(1).map((cells) => {
      const v = (k: string) => (idx[k] >= 0 ? (cells[idx[k]] ?? '').trim() : '');
      const n = (k: string) => (v(k) ? Number(v(k).replace(/[₹,\s]/g, '')) : null);
      return {
        name: v('name'), phone: v('phone'), address: v('address') || null, city: v('city') || null, district: v('district') || null, systemType: v('systemType') || null,
        capacityKw: n('capacityKw'), value: n('value') ?? 0, startDate: v('startDate') || null, consumerNumber: v('consumerNumber').replace(/\D/g, '') || null, manager: v('manager') || null,
        doneSteps: v('doneSteps').split(';').map((x) => x.trim()).filter(Boolean),
      };
    }).filter((r) => r.name));
  };
  const create = () => check.mutate(false, {
    onSuccess: (r) => { if (r.created) { qc.invalidateQueries({ queryKey: ['ops-projects'] }); toast('ok', `${r.created} projects imported`); setRows(null); } },
  });
  return (
    <div className="max-w-4xl space-y-4">
      <Card className="space-y-4 p-5">
        <p className="text-sm text-slate-600">For projects that started before you used the ERP. Each row becomes a project on the workflow you pick; the steps named in the last column are ticked as already done.</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-64"><Field label="Workflow"><Select value={t?.id ?? ''} onChange={(e) => { setTemplateId(e.target.value); check.reset(); }}>{tpl?.items.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}{x.isDefault ? ' (default)' : ''}</option>)}</Select></Field></div>
          <Button variant="secondary" onClick={() => downloadCsv('projects-import-template.csv', IMPORT_COLUMNS.map((c) => c[0]), [['Customer name', '9876543210', 'House name, street', 'Kochi', 'Ernakulam', 'On-grid', '3', '180000', todayKey(), '1155000000000', '', t?.steps.slice(0, 2).map((s) => s.name).join('; ') ?? '']])}><Download className="size-4" /> Template</Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700">
            <FileUp className="size-4" /> Choose CSV
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read(f); }} />
          </label>
        </div>
        {t && <p className="text-xs text-slate-500">Step names in {t.name}: {t.steps.map((s) => s.name).join(' · ')}</p>}
        {fileErr && <p className="text-sm text-red-600">{fileErr}</p>}
      </Card>
      {rows && (
        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm"><span className="font-medium">{rows.length}</span> project{rows.length === 1 ? '' : 's'} in the file.</p>
            <div className="flex gap-2">
              <Button variant="secondary" loading={check.isPending && check.variables === true} onClick={() => check.mutate(true)}>Check</Button>
              <Button loading={check.isPending && check.variables === false} disabled={!check.data || check.data.problems.length > 0 || check.variables !== true} onClick={create}>Import {check.data && !check.data.problems.length && check.variables === true ? check.data.ready : ''}</Button>
            </div>
          </div>
          {check.data && check.variables === true && !check.data.problems.length && <p className="text-sm text-emerald-700">Every row is fine. Import to create them.</p>}
          {check.data && check.data.problems.length > 0 && (
            <ul className="space-y-1 rounded-md bg-red-50 p-3 text-sm text-red-800">{check.data.problems.map((p) => <li key={p.row}>Row {p.row}: {p.message}</li>)}</ul>
          )}
          {check.data?.codes && <p className="text-sm text-emerald-700">Created {check.data.codes.join(', ')}. <Link to="/ops/projects" className="underline">Open projects</Link></p>}
          <ErrorText error={check.error} />
        </Card>
      )}
    </div>
  );
}
