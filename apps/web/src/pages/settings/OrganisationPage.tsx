import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ErrorText, Field, Input, PageHeader, Select, Spinner, useToast } from '../../components/ui';
import { get, patch } from '../../lib/api';
import { useCan } from '../../lib/auth';

type Org = { code: string; name: string; email: string | null; phone: string | null; address: string | null; gstin: string | null; timezone: string };

// Zones our customers are likely in; the server accepts any IANA zone.
const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Muscat', 'Asia/Bahrain', 'Asia/Singapore', 'Asia/Kathmandu', 'Asia/Dhaka', 'Asia/Colombo', 'Europe/London', 'America/New_York', 'Australia/Sydney', 'UTC'];

export default function OrganisationPage() {
  const can = useCan();
  const editable = can('company.manage');
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['company'], queryFn: () => get<Org>('/company') });
  const [form, setForm] = useState({ name: '', email: '', phone: '', address: '', gstin: '', timezone: 'Asia/Kolkata' });

  useEffect(() => {
    if (data) setForm({ name: data.name, email: data.email ?? '', phone: data.phone ?? '', address: data.address ?? '', gstin: data.gstin ?? '', timezone: data.timezone });
  }, [data]);

  const save = useMutation({
    mutationFn: () => patch('/company', { ...form, email: form.email || undefined }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['company'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['sales-dash'] });
      toast('ok', 'Organisation details saved');
    },
  });

  if (isLoading || !data) return <Spinner />;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div>
      <PageHeader title="Organisation details" subtitle="Shown on documents you send to customers." />
      <Card className="p-5">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }} className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name"><Input required disabled={!editable} value={form.name} onChange={set('name')} /></Field>
          <Field label="Company code" hint="Used in document numbers. Set by support."><Input disabled value={data.code} /></Field>
          <Field label="Email"><Input type="email" disabled={!editable} value={form.email} onChange={set('email')} /></Field>
          <Field label="Phone"><Input disabled={!editable} value={form.phone} onChange={set('phone')} /></Field>
          <Field label="GSTIN"><Input disabled={!editable} value={form.gstin} onChange={set('gstin')} /></Field>
          <Field label="Address"><Input disabled={!editable} value={form.address} onChange={set('address')} /></Field>
          <Field label="Time zone" hint="Decides when a day starts for due-today, overdue and daily reports.">
            <Select disabled={!editable} value={form.timezone} onChange={set('timezone')}>
              {(ZONES.includes(form.timezone) ? ZONES : [form.timezone, ...ZONES]).map((z) => <option key={z} value={z}>{z.replace('_', ' ')}</option>)}
            </Select>
          </Field>
          {editable && (
            <div className="sm:col-span-2 space-y-3">
              <ErrorText error={save.error} />
              <Button type="submit" loading={save.isPending}>Save changes</Button>
            </div>
          )}
        </form>
      </Card>
    </div>
  );
}
