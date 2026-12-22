// HR: employee records (code, department, reporting manager, joining date) and departments.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import { downloadCsv, todayKey } from '../../lib/ops';
import { dayText, type Department } from '../../lib/hr';
import { Badge, Button, Card, cx, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, useToast } from '../../components/ui';

interface Employee {
  id: string; name: string; email: string; phone: string | null; status: 'ACTIVE' | 'INACTIVE'; employeeCode: string | null;
  joinedOn: string | null; createdAt: string; department: { id: string; name: string } | null; manager: { id: string; name: string } | null;
  roles: string[]; regions: string[];
}
interface EmployeeList { can: { edit: boolean }; rows: Employee[] }

export default function EmployeesPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'departments' ? 'departments' : 'employees';
  const tabCls = (on: boolean) => cx('-mb-px border-b-2 px-4 py-2 text-sm font-medium', on ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800');
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Employees" subtitle="Employee codes, departments, reporting lines and joining dates. Logins, roles and teams are under Settings → Users." />
      <div className="mb-5 flex gap-1 border-b border-slate-200">
        <button className={tabCls(tab === 'employees')} onClick={() => setParams({})}>Employees</button>
        <button className={tabCls(tab === 'departments')} onClick={() => setParams({ tab: 'departments' })}>Departments</button>
      </div>
      {tab === 'employees' ? <Employees /> : <Departments />}
    </div>
  );
}

const useDeps = () => useQuery({ queryKey: ['departments'], queryFn: () => get<Department[]>('/hr/departments') });

function Employees() {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [dep, setDep] = useState('');
  const [inactive, setInactive] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const deps = useDeps();
  const qs = new URLSearchParams({ ...(debounced && { q: debounced }), ...(dep && { departmentId: dep }), ...(inactive && { inactive: '1' }) });
  const list = useQuery({ queryKey: ['employees', qs.toString()], queryFn: () => get<EmployeeList>(`/hr/employees?${qs}`) });
  const exportCsv = () => list.data && downloadCsv(`employees-${todayKey()}.csv`,
    ['Name', 'Code', 'Email', 'Phone', 'Department', 'Reporting manager', 'Joined', 'Roles', 'Regions', 'Status'],
    list.data.rows.map((e) => [e.name, e.employeeCode, e.email, e.phone, e.department?.name, e.manager?.name, e.joinedOn, e.roles.join(', '), e.regions.join(', '), e.status === 'ACTIVE' ? 'Active' : 'Inactive']));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-slate-400" />
          <Input className="pl-9" placeholder="Name, code, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="w-48"><Select value={dep} onChange={(e) => setDep(e.target.value)}>
          <option value="">All departments</option>
          {deps.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          <option value="none">No department</option>
        </Select></div>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Include people who left</label>
        <Button variant="secondary" className="ml-auto" disabled={!list.data?.rows.length} onClick={exportCsv}>Export</Button>
      </div>
      <ErrorText error={list.error} />
      {list.isLoading ? <Spinner /> : (
        <Table head={['Name', 'Code', 'Department', 'Reporting manager', 'Joined', 'Roles', 'Region', 'Status', '']} empty={!list.data?.rows.length}>
          {list.data?.rows.map((e) => (
            <tr key={e.id} className={cx(e.status !== 'ACTIVE' && 'opacity-60')}>
              <td className="px-4 py-2.5"><div className="font-medium">{e.name}</div><div className="text-xs text-slate-500">{e.email}</div></td>
              <td className="px-4 py-2.5 tabular-nums">{e.employeeCode ?? <span className="text-slate-400">—</span>}</td>
              <td className="px-4 py-2.5">{e.department?.name ?? <span className="text-slate-400">—</span>}</td>
              <td className="px-4 py-2.5">{e.manager?.name ?? <span className="text-slate-400">—</span>}</td>
              <td className="whitespace-nowrap px-4 py-2.5">{e.joinedOn ? dayText(e.joinedOn, true) : <span className="text-slate-400" title="Absences count from the day they were added">added {new Date(e.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>}</td>
              <td className="px-4 py-2.5 text-slate-600">{e.roles.join(', ') || '—'}</td>
              <td className="px-4 py-2.5 text-slate-600">{e.regions.join(', ') || '—'}</td>
              <td className="px-4 py-2.5"><Badge color={e.status === 'ACTIVE' ? 'green' : 'gray'}>{e.status === 'ACTIVE' ? 'Active' : 'Left'}</Badge></td>
              <td className="px-4 py-2.5 text-right">{list.data.can.edit && <Button variant="ghost" title="Edit" onClick={() => setEditing(e)}><Pencil className="size-4" /></Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      <EditModal emp={editing} all={list.data?.rows ?? []} deps={deps.data ?? []} onClose={() => setEditing(null)} />
    </div>
  );
}

function EditModal({ emp, all, deps, onClose }: { emp: Employee | null; all: Employee[]; deps: Department[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ employeeCode: '', departmentId: '', managerId: '', joinedOn: '' });
  useEffect(() => {
    if (emp) setF({ employeeCode: emp.employeeCode ?? '', departmentId: emp.department?.id ?? '', managerId: emp.manager?.id ?? '', joinedOn: emp.joinedOn ?? '' });
    save.reset();
  }, [emp]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = useQuery({ queryKey: ['employees', 'all-active'], queryFn: () => get<EmployeeList>('/hr/employees'), enabled: !!emp });
  const save = useMutation({
    mutationFn: () => patch(`/hr/employees/${emp!.id}`, {
      employeeCode: f.employeeCode.trim() || null, departmentId: f.departmentId || null, managerId: f.managerId || null, joinedOn: f.joinedOn || null,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['employees'] }); qc.invalidateQueries({ queryKey: ['departments'] }); onClose(); toast('ok', 'Saved'); },
  });
  const managers = (people.data?.rows ?? all).filter((p) => p.id !== emp?.id && p.status === 'ACTIVE');
  return (
    <Modal open={!!emp} title={emp ? `Edit ${emp.name}` : ''} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Employee code"><Input autoFocus value={f.employeeCode} placeholder="e.g. EMP-014" onChange={(e) => setF({ ...f, employeeCode: e.target.value })} /></Field>
        <Field label="Date of joining" hint="Absences are counted from this day"><Input type="date" value={f.joinedOn} onChange={(e) => setF({ ...f, joinedOn: e.target.value })} /></Field>
        <Field label="Department">
          <Select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}>
            <option value="">No department</option>
            {deps.filter((d) => d.active || d.id === f.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
        </Field>
        <Field label="Reporting manager" hint="Their manager sees their attendance and approves corrections">
          <Select value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}>
            <option value="">Nobody</option>
            {managers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <div className="sm:col-span-2"><ErrorText error={save.error} /></div>
      </div>
    </Modal>
  );
}

function Departments() {
  const can = useCan();
  const qc = useQueryClient();
  const toast = useToast();
  const deps = useDeps();
  const [editing, setEditing] = useState<{ id?: string; name: string } | null>(null);
  const edit = can('employees.manage');
  const done = (msg: string) => { qc.invalidateQueries({ queryKey: ['departments'] }); qc.invalidateQueries({ queryKey: ['employees'] }); toast('ok', msg); };
  const save = useMutation({
    mutationFn: () => (editing!.id ? patch(`/hr/departments/${editing!.id}`, { name: editing!.name }) : post('/hr/departments', { name: editing!.name })),
    onSuccess: () => { setEditing(null); done('Saved'); },
  });
  const toggle = useMutation({ mutationFn: (d: Department) => patch(`/hr/departments/${d.id}`, { active: !d.active }), onSuccess: () => done('Saved'), onError: (e) => toast('err', e.message) });
  const remove = useMutation({ mutationFn: (d: Department) => del(`/hr/departments/${d.id}`), onSuccess: () => done('Department removed'), onError: (e) => toast('err', e.message) });
  return (
    <div className="max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-500">Group people for reports and the daily attendance view.</p>
        {edit && <Button onClick={() => { save.reset(); setEditing({ name: '' }); }}><Plus className="size-4" /> Add department</Button>}
      </div>
      {deps.isLoading ? <Spinner /> : !deps.data?.length ? <Card className="p-6 text-center text-sm text-slate-500">No departments yet.</Card> : (
        <Table head={['Department', 'People', 'Status', '']}>
          {deps.data.map((d) => (
            <tr key={d.id} className={cx(!d.active && 'opacity-60')}>
              <td className="px-4 py-2.5 font-medium">{d.name}</td>
              <td className="px-4 py-2.5 tabular-nums">{d.people || '—'}</td>
              <td className="px-4 py-2.5"><Badge color={d.active ? 'green' : 'gray'}>{d.active ? 'Active' : 'Off'}</Badge></td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right">
                {edit && <>
                  <Button variant="ghost" onClick={() => { save.reset(); setEditing(d); }}>Rename</Button>
                  <Button variant="ghost" onClick={() => toggle.mutate(d)}>{d.active ? 'Switch off' : 'Switch on'}</Button>
                  {!d.people && <Button variant="ghost" title="Remove" onClick={() => confirm(`Remove ${d.name}?`) && remove.mutate(d)}><Trash2 className="size-4" /></Button>}
                </>}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={!!editing} title={editing?.id ? 'Rename department' : 'Add department'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button disabled={(editing?.name.trim().length ?? 0) < 2} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <Field label="Name"><Input autoFocus value={editing.name} placeholder="e.g. Installation" onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <ErrorText error={save.error} />
          </div>
        )}
      </Modal>
    </div>
  );
}
