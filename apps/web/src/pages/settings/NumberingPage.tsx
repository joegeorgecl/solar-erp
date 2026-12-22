import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorText, Field, Input, Modal, PageHeader, Spinner, useToast } from '../../components/ui';
import { get, patch } from '../../lib/api';

type Series = { key: string; label: string; prefix: string; padding: number; next: number; example: string };

/** Live preview of what the server will produce (same tokens as apps/api/src/common/numbering.ts). */
function preview(prefix: string, padding: number, n: number) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const fy = m >= 4 ? y : y - 1;
  const p = prefix
    .replaceAll('{YYYY}', String(y))
    .replaceAll('{YY}', String(y).slice(2))
    .replaceAll('{FY}', `${String(fy).slice(2)}-${String(fy + 1).slice(2)}`)
    .replaceAll('{MM}', String(m).padStart(2, '0'));
  return p + String(Math.max(1, n || 1)).padStart(padding || 1, '0');
}

export default function NumberingPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['numbering'], queryFn: () => get<Series[]>('/company/numbering') });
  const [editing, setEditing] = useState<Series | null>(null);
  const [form, setForm] = useState({ prefix: '', padding: '4', next: '' });

  const save = useMutation({
    mutationFn: () => {
      const s = editing!;
      return patch(`/company/numbering/${s.key}`, {
        prefix: form.prefix,
        padding: Number(form.padding),
        ...(Number(form.next) !== s.next && { next: Number(form.next) }),
      });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['numbering'] }); toast('ok', 'Numbering saved'); setEditing(null); },
  });

  if (isLoading || !data) return <Spinner />;
  return (
    <div>
      <PageHeader title="Document numbering" subtitle="How new leads, quotes and other documents are numbered." />
      <Card className="divide-y divide-slate-100">
        {data.map((s) => (
          <div key={s.key} className="flex items-center gap-4 px-5 py-4">
            <div className="flex-1">
              <div className="font-medium">{s.label}</div>
              <div className="text-sm text-slate-500">Next number: <span className="font-mono text-slate-800">{s.example}</span></div>
            </div>
            <Button variant="secondary" onClick={() => { save.reset(); setForm({ prefix: s.prefix, padding: String(s.padding), next: String(s.next) }); setEditing(s); }}>Change</Button>
          </div>
        ))}
      </Card>

      <Modal open={!!editing} title={`Numbering for ${editing?.label.toLowerCase()}`} onClose={() => setEditing(null)}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
        <Field label="Prefix" hint="You can use {FY} for the financial year (26-27), {YYYY} or {YY} for the year, {MM} for the month.">
          <Input value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value })} placeholder="e.g. QT/{FY}/" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Digits"><Input type="number" min={1} max={10} value={form.padding} onChange={(e) => setForm({ ...form, padding: e.target.value })} /></Field>
          <Field label="Next number" hint="Can only go up, so numbers are never reused."><Input type="number" min={1} value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} /></Field>
        </div>
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm">Next one will be <span className="font-mono font-semibold">{preview(form.prefix, Number(form.padding), Number(form.next))}</span></p>
        <ErrorText error={save.error} />
      </Modal>
    </div>
  );
}
