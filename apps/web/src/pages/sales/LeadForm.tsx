import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { Button, ErrorText, Field, Input, Modal, Select, cx } from '../../components/ui';
import { ApiError, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import { fromLocalInput, toLocalInput, useSalesMeta, type Intent, type Lead } from '../../lib/sales';
import CustomFieldInput, { toFormValue } from './CustomFieldInput';

type Form = {
  name: string; phone: string; altPhone: string; email: string; sourceId: string; intent: Intent; segment: string; requirement: string;
  estimatedValue: string; city: string; address: string; pincode: string; regionId: string; assignedToId: string; remark: string; nextFollowUpAt: string;
};

const fromLead = (l?: Lead): Form => ({
  name: l?.name ?? '', phone: l?.phone ?? '', altPhone: l?.altPhone ?? '', email: l?.email ?? '', sourceId: l?.sourceId ?? '', intent: l?.intent ?? 'WARM',
  segment: l?.segment ?? '', requirement: l?.requirement ?? '', estimatedValue: l?.estimatedValue?.toString() ?? '', city: l?.city ?? '', address: l?.address ?? '',
  pincode: l?.pincode ?? '', regionId: l?.regionId ?? '', assignedToId: 'auto', remark: '', nextFollowUpAt: toLocalInput(l?.nextFollowUpAt ?? null),
});

/** Add a new lead, or edit an existing one's details. */
export default function LeadForm({ lead, onClose, onSaved }: { lead?: Lead; onClose: () => void; onSaved: (l: Lead) => void }) {
  const qc = useQueryClient();
  const can = useCan();
  const { data: me } = useMe();
  const { data: meta } = useSalesMeta();
  const [form, setForm] = useState<Form>(() => fromLead(lead));
  const [duplicate, setDuplicate] = useState<{ code: string; name: string } | null>(null);
  const [custom, setCustom] = useState<Record<string, string | boolean>>(() => Object.fromEntries(Object.entries(lead?.custom ?? {}).map(([k, v]) => [k, toFormValue(v)])));
  const fields = meta?.fields ?? [];
  const editing = !!lead;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  const save = useMutation({
    mutationFn: (allowDuplicate: boolean) => {
      const opt = (v: string) => v.trim() || null;
      const body: Record<string, unknown> = {
        name: form.name, phone: form.phone, altPhone: opt(form.altPhone), email: opt(form.email), sourceId: form.sourceId || null, intent: form.intent,
        segment: opt(form.segment), requirement: opt(form.requirement), estimatedValue: form.estimatedValue ? Number(form.estimatedValue) : null,
        city: opt(form.city), address: opt(form.address), pincode: opt(form.pincode), regionId: form.regionId || null, nextFollowUpAt: fromLocalInput(form.nextFollowUpAt),
      };
      if (fields.length) {
        body.custom = Object.fromEntries(fields.map((f) => {
          const v = custom[f.key];
          return [f.key, f.type === 'CHECKBOX' ? v === true : typeof v === 'string' && v.trim() ? v.trim() : null];
        }));
      }
      if (editing) return patch<Lead>(`/sales/leads/${lead!.id}`, body);
      if (form.assignedToId !== 'auto') body.assignedToId = form.assignedToId === 'none' ? null : form.assignedToId;
      if (form.remark.trim()) body.remark = form.remark.trim();
      return post<Lead>('/sales/leads', { ...body, allowDuplicate });
    },
    onSuccess: (l) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['lead', l.id] });
      qc.invalidateQueries({ queryKey: ['usage'] });
      onSaved(l);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409 && !editing) {
        setDuplicate({ code: e.message.split(': ')[1] ?? '', name: '' });
      }
    },
  });

  return (
    <Modal
      open
      wide
      title={editing ? `Edit ${lead!.code}` : 'Add lead'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {duplicate ? (
            <Button loading={save.isPending} onClick={() => save.mutate(true)}>Add anyway</Button>
          ) : (
            <Button loading={save.isPending} onClick={() => save.mutate(false)}>{editing ? 'Save changes' : 'Add lead'}</Button>
          )}
        </>
      }
    >
      <Section title="Contact">
        <Field label="Customer name *"><Input autoFocus value={form.name} onChange={set('name')} /></Field>
        <Field label="Phone *"><Input type="tel" value={form.phone} onChange={(e) => { setDuplicate(null); set('phone')(e); }} /></Field>
        <Field label="Alternate phone"><Input type="tel" value={form.altPhone} onChange={set('altPhone')} /></Field>
        <Field label="Email"><Input type="email" value={form.email} onChange={set('email')} /></Field>
      </Section>

      <Section title="Interest">
        <Field label="Source">
          <Select value={form.sourceId} onChange={set('sourceId')}>
            <option value="">Not known</option>
            {meta?.sources.filter((s) => s.active || s.id === form.sourceId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label="Intent">
          <div className="flex gap-2">
            {(['HOT', 'WARM', 'COLD'] as Intent[]).map((i) => (
              <button
                key={i}
                type="button"
                onClick={() => setForm({ ...form, intent: i })}
                className={cx('flex-1 rounded-lg border px-3 py-2 text-sm font-medium', form.intent === i ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-300 text-slate-600 hover:bg-slate-50')}
              >
                {i[0] + i.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Segment" hint="e.g. Residential, Commercial">
          <Input list="segments" value={form.segment} onChange={set('segment')} />
          <datalist id="segments"><option value="Residential" /><option value="Commercial" /><option value="Industrial" /></datalist>
        </Field>
        <Field label="Estimated value (₹)"><Input type="number" min={0} value={form.estimatedValue} onChange={set('estimatedValue')} /></Field>
        <div className="sm:col-span-2">
          <Field label="Requirement" hint="What does the customer want?"><Input value={form.requirement} onChange={set('requirement')} /></Field>
        </div>
      </Section>

      <Section title="Location">
        <Field label="City / town"><Input value={form.city} onChange={set('city')} /></Field>
        <Field label="Region">
          <Select value={form.regionId} onChange={set('regionId')}>
            <option value="">—</option>
            {meta?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </Field>
        <Field label="Address"><Input value={form.address} onChange={set('address')} /></Field>
        <Field label="PIN code"><Input value={form.pincode} onChange={set('pincode')} /></Field>
      </Section>

      {fields.length > 0 && (
        <Section title="More details">
          {fields.map((f) => <CustomFieldInput key={f.id} field={f} value={custom[f.key]} onChange={(v) => setCustom({ ...custom, [f.key]: v })} />)}
        </Section>
      )}

      <Section title={editing ? 'Follow-up' : 'Assignment & follow-up'}>
        {!editing && (
          <Field label="Assign to">
            {can('leads.assign') ? (
              <Select value={form.assignedToId} onChange={set('assignedToId')}>
                <option value="auto">Automatic (assignment rules)</option>
                <option value="none">Nobody for now</option>
                {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            ) : (
              <Input disabled value={`${me?.name} (you)`} />
            )}
          </Field>
        )}
        <Field label="Next follow-up"><Input type="datetime-local" value={form.nextFollowUpAt} onChange={set('nextFollowUpAt')} /></Field>
        {!editing && (
          <div className="sm:col-span-2">
            <Field label="First remark"><Input value={form.remark} onChange={set('remark')} placeholder="e.g. Called from website form, wants a site visit" /></Field>
          </div>
        )}
      </Section>

      {duplicate && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          A lead with this phone already exists{duplicate.code && `: ${duplicate.code}`}. Check it first, or add this one anyway.
        </p>
      )}
      {!(save.error instanceof ApiError && save.error.status === 409) && <ErrorText error={save.error} />}
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </div>
  );
}
