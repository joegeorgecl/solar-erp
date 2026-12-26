import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Building2, ShieldCheck, Users } from 'lucide-react';
import { Button, ErrorText, Field, Input } from '../components/ui';
import { useLogin } from '../lib/auth';

export default function LoginPage() {
  const login = useLogin();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await login(email, password);
      nav(me.kind === 'platform' ? '/platform' : '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-gradient-to-br from-brand-700 via-brand-600 to-indigo-500 p-12 text-white lg:flex">
        <div className="flex items-center gap-3 text-lg font-semibold">
          <div className="grid size-9 place-items-center rounded-lg bg-white/15 font-bold">S</div>
          Solar ERP
        </div>
        <div>
          <h2 className="text-4xl font-semibold leading-tight">Run sales, projects and service<br />from one place.</h2>
          <ul className="mt-8 space-y-4 text-brand-100">
            <li className="flex gap-3"><Users className="size-5 shrink-0" /> Leads, telecalling and field visits</li>
            <li className="flex gap-3"><Building2 className="size-5 shrink-0" /> Projects, inventory and AMC</li>
            <li className="flex gap-3"><ShieldCheck className="size-5 shrink-0" /> Your company's data stays yours</li>
          </ul>
        </div>
        <p className="text-sm text-brand-100">© {new Date().getFullYear()} Solar ERP</p>
      </div>

      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-5">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Log in</h1>
            <p className="mt-1 text-sm text-slate-500">Use your work email. We'll open your company's workspace.</p>
          </div>
          <Field label="Work email">
            <Input type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <ErrorText error={error} />
          <Button type="submit" loading={busy} className="w-full">Log in</Button>
          <p className="text-center text-xs text-slate-500">Forgot your password? Ask your company admin to reset it.</p>
        </form>
      </div>
    </div>
  );
}
