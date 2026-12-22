import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, Table, useToast } from '../../components/ui';
import { del, get, patch, post } from '../../lib/api';
import { useCan } from '../../lib/auth';
import type { Region } from '../../lib/types';

export default function RegionsPage() {
  const can = useCan();
  const manage = can('regions.manage');
  const qc = useQueryClient();
  const toast = useToast();
  const regions = useQuery({ queryKey: ['regions'], queryFn: () => get<Region[]>('/regions') });
  const [editing, setEditing] = useState<Region | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', state: '', parentId: '' });

  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, state: form.state || undefined, parentId: form.parentId || null };
      return editing === 'new' ? post('/regions', body) : patch(`/regions/${(editing as Region).id}`, body);
    },
    onSuccess: () => { toast('ok', 'Region saved'); setEditing(null); qc.invalidateQueries({ queryKey: ['regions'] }); },
  });
  const remove = useMutation({
    mutationFn: (r: Region) => del(`/regions/${r.id}`),
    onSuccess: () => { toast('ok', 'Region deleted'); qc.invalidateQueries({ queryKey: ['regions'] }); },
  });

  function open(r: Region | 'new') {
    save.reset();
    setEditing(r);
    setForm(r === 'new' ? { name: '', state: '', parentId: '' } : { name: r.name, state: r.state ?? '', parentId: r.parentId ?? '' });
  }

  if (regions.isLoading) return <Spinner />;
  return (
    <div>
      <PageHeader title="Regions" subtitle="Areas your teams cover. Used to route leads and filter reports." actions={manage && <Button onClick={() => open('new')}><Plus className="size-4" /> New region</Button>} />
      <Table head={['Region', 'State', 'Inside', 'Users', '']} empty={!regions.data!.length}>
        {regions.data!.map((r) => (
          <tr key={r.id} className="hover:bg-slate-50">
            <td className="px-4 py-3 font-medium">{r.name}</td>
            <td className="px-4 py-3 text-slate-600">{r.state ?? '—'}</td>
            <td className="px-4 py-3 text-slate-600">{r.parent?.name ?? '—'}</td>
            <td className="px-4 py-3 text-slate-600">{r._count.users}</td>
            <td className="px-4 py-3 text-right">
              {manage && (
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" title="Edit" onClick={() => open(r)}><Pencil className="size-4" /></Button>
                  <Button variant="ghost" title="Delete" onClick={() => confirm(`Delete region "${r.name}"?`) && remove.mutate(r)}><Trash2 className="size-4" /></Button>
                </div>
              )}
            </td>
          </tr>
        ))}
      </Table>

      <Modal open={!!editing} title={editing === 'new' ? 'New region' : 'Edit region'} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save region</Button></>}>
        <Field label="Region name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Thrissur" /></Field>
        <Field label="State"><Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="e.g. Kerala" /></Field>
        <Field label="Inside region" hint="Optional. E.g. Thrissur inside Central Kerala.">
          <Select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
            <option value="">None</option>
            {regions.data!.filter((r) => editing === 'new' || r.id !== editing?.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </Field>
        <ErrorText error={save.error} />
      </Modal>
    </div>
  );
}
