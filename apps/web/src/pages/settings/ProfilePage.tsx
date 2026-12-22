import { useState, type FormEvent } from 'react';
import { Button, Card, ErrorText, Field, Input, PageHeader, useToast } from '../../components/ui';
import { post } from '../../lib/api';
import { useMe } from '../../lib/auth';

export default function ProfilePage() {
  const { data: me } = useMe();
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.newPassword !== form.confirm) return setError(new Error('The new passwords do not match'));
    setBusy(true);
    try {
      await post('/auth/change-password', { currentPassword: form.currentPassword, newPassword: form.newPassword });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      toast('ok', 'Password changed');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Profile" subtitle="Your account details." />
      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        <div><div className="text-xs uppercase text-slate-500">Name</div><div className="mt-1 font-medium">{me?.name}</div></div>
        <div><div className="text-xs uppercase text-slate-500">Email</div><div className="mt-1 font-medium">{me?.email}</div></div>
        {me?.company && <div><div className="text-xs uppercase text-slate-500">Company</div><div className="mt-1 font-medium">{me.company.name}</div></div>}
      </Card>
      <Card className="p-5">
        <h2 className="mb-4 font-semibold">Change password</h2>
        <form onSubmit={submit} className="max-w-sm space-y-4">
          <Field label="Current password"><Input type="password" required value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></Field>
          <Field label="New password" hint="At least 8 characters."><Input type="password" required minLength={8} value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} /></Field>
          <Field label="Confirm new password"><Input type="password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} /></Field>
          <ErrorText error={error} />
          <Button type="submit" loading={busy}>Change password</Button>
        </form>
      </Card>
    </div>
  );
}
