import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, FlaskConical, Pencil, Plus, RefreshCw, Trash2, Upload, Zap } from 'lucide-react';
import { Badge, Button, Card, ErrorText, Field, Input, Modal, PageHeader, Select, Spinner, cx, fmtDate, useToast } from '../../components/ui';
import { del, get, patch, post, put } from '../../lib/api';
import { TEMPLATE_STATUS, VALUE_LABELS, type WaSettings, type WaTemplate } from '../../lib/wa';

const textareaCls = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:ring-4 focus:ring-brand-100/70';

/** Show {{values}} as chips inside template text. */
function TemplateText({ body }: { body: string }) {
  return (
    <span className="whitespace-pre-wrap">
      {body.split(/({{\s*[a-z0-9_]+\s*}})/gi).map((p, i) => (/^{{/.test(p) ? <span key={i} className="mx-0.5 rounded bg-emerald-100 px-1 font-mono text-[12px] text-emerald-800">{p.replace(/\s/g, '')}</span> : p))}
    </span>
  );
}

// ── Templates ──

export function WaTemplatesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, error } = useQuery({ queryKey: ['wa-templates'], queryFn: () => get<{ items: WaTemplate[]; live: boolean; canManage: boolean }>('/whatsapp/templates') });
  const [editing, setEditing] = useState<WaTemplate | 'new' | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['wa-templates'] });
  const submit = useMutation({ mutationFn: (id: string) => post(`/whatsapp/templates/${id}/submit`), onSuccess: () => { toast('ok', 'Sent to Meta for approval'); refresh(); }, onError: (e: Error) => toast('err', e.message) });
  const sync = useMutation({ mutationFn: () => post<{ updated: number; added: number }>('/whatsapp/templates/sync'), onSuccess: (r) => { toast('ok', `Updated ${r.updated}${r.added ? `, added ${r.added} from Meta` : ''}`); refresh(); }, onError: (e: Error) => toast('err', e.message) });
  const remove = useMutation({ mutationFn: (id: string) => del(`/whatsapp/templates/${id}`), onSuccess: refresh, onError: (e: Error) => toast('err', e.message) });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorText error={error} />;
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="WhatsApp templates"
        subtitle="Ready-made messages. WhatsApp only lets a business start a chat, or write after 24 hours of silence, with a template Meta has approved."
        actions={data.canManage && (
          <>
            {data.live && <Button variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="size-4" /> Check approvals</Button>}
            <Button onClick={() => setEditing('new')}><Plus className="size-4" /> New template</Button>
          </>
        )}
      />
      {!data.live && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <FlaskConical className="mt-0.5 size-4 shrink-0" />
          <span>Test mode: every template can be tried in the inbox. Once your number is connected, send each template to Meta for approval; only approved ones can be sent.</span>
        </div>
      )}
      <div className="space-y-3">
        {data.items.map((t) => (
          <Card key={t.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-slate-900">{t.name}</span>
                  <Badge>{t.language}</Badge>
                  <Badge>{t.category === 'MARKETING' ? 'Marketing' : 'Utility'}</Badge>
                  <Badge color={TEMPLATE_STATUS[t.status].color}>{TEMPLATE_STATUS[t.status].label}</Badge>
                  {t.automations?.filter((a) => a.enabled).map((a) => <Badge key={a.event} color="brand"><Zap className="mr-1 size-3" />Automatic</Badge>)}
                </div>
                {t.reason && <p className="mt-1 text-xs text-red-600">Meta: {t.reason}</p>}
              </div>
              {data.canManage && (
                <div className="flex gap-1">
                  {data.live && (t.status === 'draft' || t.status === 'rejected') && <Button variant="secondary" className="px-2.5 py-1.5" loading={submit.isPending && submit.variables === t.id} onClick={() => submit.mutate(t.id)}><Upload className="size-4" /> Send for approval</Button>}
                  <Button variant="ghost" className="px-2" title="Edit" onClick={() => setEditing(t)}><Pencil className="size-4" /></Button>
                  <Button variant="ghost" className="px-2 text-red-600" title="Delete" onClick={() => confirm(`Delete the template ${t.name}?${t.automations?.some((a) => a.enabled) ? ' It is used by an automatic message, which will stop.' : ''}`) && remove.mutate(t.id)}><Trash2 className="size-4" /></Button>
                </div>
              )}
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-700"><TemplateText body={t.body} /></p>
          </Card>
        ))}
        {!data.items.length && <Card className="p-10 text-center text-sm text-slate-500">No templates yet.</Card>}
      </div>
      <TemplateEditor value={editing} live={data.live} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />
    </div>
  );
}

function TemplateEditor({ value, live, onClose, onSaved }: { value: WaTemplate | 'new' | null; live: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: '', language: 'en', category: 'UTILITY', body: '' });
  useEffect(() => {
    if (value && value !== 'new') setF({ name: value.name, language: value.language, category: value.category, body: value.body });
    else if (value === 'new') setF({ name: '', language: 'en', category: 'UTILITY', body: 'Hello {{name}}, ' });
  }, [value]);
  const save = useMutation({
    mutationFn: () => (value && value !== 'new' ? patch(`/whatsapp/templates/${value.id}`, f) : post('/whatsapp/templates', f)),
    onSuccess: onSaved,
  });
  const used = [...new Set([...f.body.matchAll(/{{\s*([a-z0-9_]+)\s*}}/gi)].map((m) => m[1]))];
  const approved = value && value !== 'new' && value.status !== 'draft';
  return (
    <Modal wide open={!!value} onClose={onClose} title={value === 'new' ? 'New template' : 'Edit template'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name" hint="Small letters, numbers and _"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase().replace(/[\s-]+/g, '_') })} placeholder="visit_reminder" /></Field>
        <Field label="Language" hint="en, ml, hi, ta…"><Input value={f.language} onChange={(e) => setF({ ...f, language: e.target.value.trim() })} /></Field>
        <Field label="Kind" hint="Utility: about an order or visit. Marketing: offers.">
          <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option></Select>
        </Field>
      </div>
      <Field label="Message" hint="Put values in double braces, like {{name}}. A value cannot be the very first or last thing in the message.">
        <textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={5} className={textareaCls} />
      </Field>
      <div className="flex flex-wrap gap-1.5 text-xs">
        <span className="text-slate-500">Add a value:</span>
        {Object.entries(VALUE_LABELS).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setF({ ...f, body: `${f.body}{{${k}}}` })} className={cx('rounded border px-1.5 py-0.5', used.includes(k) ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50')} title={label}>{`{{${k}}}`}</button>
        ))}
      </div>
      {approved && live && <p className="text-sm text-amber-700">Changing the message means sending it to Meta for approval again.</p>}
      <ErrorText error={save.error} />
    </Modal>
  );
}

// ── Settings ──

function CopyField({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const toast = useToast();
  return (
    <Field label={label} hint={hint}>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
        <Button type="button" variant="secondary" className="px-2.5" title="Copy" onClick={() => navigator.clipboard.writeText(value).then(() => toast('ok', 'Copied'))}><Copy className="size-4" /></Button>
      </div>
    </Field>
  );
}

export function WaSettingsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading, error } = useQuery({ queryKey: ['wa-settings'], queryFn: () => get<WaSettings>('/whatsapp/settings') });
  const [f, setF] = useState({ phoneNumberId: '', wabaId: '', accessToken: '', appSecret: '' });
  useEffect(() => { if (data) setF({ phoneNumberId: data.account.phoneNumberId ?? '', wabaId: data.account.wabaId ?? '', accessToken: '', appSecret: '' }); }, [data]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['wa-settings'] }); qc.invalidateQueries({ queryKey: ['wa-inbox'] }); qc.invalidateQueries({ queryKey: ['wa-templates'] }); };

  const save = useMutation({
    mutationFn: async () => {
      const a = data!.account;
      const body: Record<string, unknown> = {};
      if (f.phoneNumberId !== (a.phoneNumberId ?? '')) body.phoneNumberId = f.phoneNumberId.trim();
      if (f.wabaId !== (a.wabaId ?? '')) body.wabaId = f.wabaId.trim();
      if (f.accessToken.trim()) body.accessToken = f.accessToken.trim();
      if (f.appSecret.trim()) body.appSecret = f.appSecret.trim();
      if (Object.keys(body).length) await put('/whatsapp/settings', body);
      return post<{ displayPhone?: string; verifiedName?: string }>('/whatsapp/settings/connect');
    },
    onSuccess: (r) => { toast('ok', `Connected ${r.displayPhone ?? ''}`.trim()); refresh(); },
    onError: (e: Error) => { toast('err', e.message); refresh(); },
  });
  const saveOnly = useMutation({
    mutationFn: (b: Record<string, unknown>) => put('/whatsapp/settings', b),
    onSuccess: () => { toast('ok', 'Saved'); refresh(); },
    onError: (e: Error) => toast('err', e.message),
  });
  const disconnect = useMutation({ mutationFn: () => post('/whatsapp/settings/disconnect'), onSuccess: () => { toast('ok', 'Back in test mode'); refresh(); } });
  const auto = useMutation({
    mutationFn: ({ event, ...b }: { event: string; templateId?: string | null; enabled: boolean }) => put(`/whatsapp/automations/${event}`, b),
    onSuccess: refresh,
    onError: (e: Error) => toast('err', e.message),
  });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorText error={error} />;
  const a = data.account;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title="WhatsApp settings" subtitle="Connect your WhatsApp Business number and choose which messages go out by themselves." />

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">WhatsApp Business number</h2>
            {a.live ? (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 className="size-4" /> Connected{a.displayPhone && <>: <b>{a.displayPhone}</b></>}{a.verifiedName && <> ({a.verifiedName})</>}</p>
            ) : (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-amber-700"><FlaskConical className="size-4" /> Test mode. Everything works, but no message reaches a customer.</p>
            )}
          </div>
          {a.live && <Button variant="secondary" loading={disconnect.isPending} onClick={() => confirm('Go back to test mode? Messages stop going out until you connect again.') && disconnect.mutate()}>Back to test mode</Button>}
        </div>
        {a.lastError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Last problem from Meta: {a.lastError}</p>}

        <details className="mt-4 rounded-lg border border-slate-200 bg-slate-50/60 p-4 text-sm text-slate-700" open={!a.live}>
          <summary className="cursor-pointer font-medium text-slate-800">What you need from Meta</summary>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>A verified Meta Business account, and an app with the <b>WhatsApp</b> product added (developers.facebook.com).</li>
            <li>A phone number added to WhatsApp in that app. It cannot be in use in the ordinary WhatsApp app at the same time.</li>
            <li>From <b>WhatsApp → API setup</b>: the <b>Phone number ID</b> and the <b>WhatsApp Business Account ID</b>.</li>
            <li>A <b>permanent access token</b> from a system user (Business settings → System users) with the whatsapp_business_messaging and whatsapp_business_management permissions.</li>
            <li>The <b>App secret</b> from App settings → Basic, so this system can check that incoming messages really come from Meta.</li>
            <li>In <b>WhatsApp → Configuration</b>, set the webhook to the address and verify token below, and subscribe to <b>messages</b>.</li>
          </ol>
          <p className="mt-2 text-xs text-slate-500">Meta charges per conversation; see Meta’s WhatsApp pricing page.</p>
        </details>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <CopyField label="Webhook address (callback URL)" value={`${window.location.origin}/api/whatsapp/webhook`} hint="Must be your public https address, e.g. your live site, not localhost." />
          <CopyField label="Verify token" value={a.verifyToken} />
        </div>

        <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <Field label="Phone number ID"><Input value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="1234567890123456" /></Field>
          <Field label="WhatsApp Business Account ID" hint="Needed to send templates for approval."><Input value={f.wabaId} onChange={(e) => setF({ ...f, wabaId: e.target.value.replace(/\D/g, '') })} inputMode="numeric" /></Field>
          <Field label="Access token" hint={a.hasToken ? 'Saved. Leave empty to keep it.' : undefined}><Input type="password" autoComplete="off" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} placeholder={a.hasToken ? '••••••••••••' : 'EAAG…'} /></Field>
          <Field label="App secret" hint={a.hasSecret ? 'Saved. Leave empty to keep it.' : 'Recommended'}><Input type="password" autoComplete="off" value={f.appSecret} onChange={(e) => setF({ ...f, appSecret: e.target.value })} placeholder={a.hasSecret ? '••••••••••••' : ''} /></Field>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <Button type="submit" loading={save.isPending}>{a.live ? 'Save and check again' : 'Save and connect'}</Button>
            <span className="text-xs text-slate-500">The number and token are checked with Meta before going live. Tokens are stored encrypted.</span>
          </div>
        </form>
        {a.lastWebhookAt && <p className="mt-3 text-xs text-slate-500">Last message from Meta: {fmtDate(a.lastWebhookAt)}</p>}
      </Card>

      <Card className="p-5">
        <h2 className="font-semibold text-slate-900">New numbers</h2>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 rounded border-slate-300" checked={a.autoCreateLeads} onChange={(e) => saveOnly.mutate({ autoCreateLeads: e.target.checked })} />
          <span>
            <span className="font-medium text-slate-800">Make a lead when a new number writes in</span>
            <span className="block text-slate-500">The lead gets the source “WhatsApp” and is handed out by your lead assignment rules (Sales settings). Numbers that match an existing lead are linked to it.</span>
          </span>
        </label>
      </Card>

      <Card className="p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-900">Automatic messages</h2>
            <p className="mt-1 text-sm text-slate-500">Sent to the customer’s phone when these things happen. {a.live ? 'Only Meta-approved templates go out.' : 'In test mode they are saved in the inbox only.'}</p>
          </div>
          <Link to="/whatsapp/templates" className="text-sm font-medium text-brand-700 hover:underline">Edit templates</Link>
        </div>
        <div className="mt-4 divide-y divide-slate-100">
          {data.events.map((ev) => {
            const tpl = data.templates.find((t) => t.id === ev.template?.id);
            const notApproved = a.live && ev.enabled && ev.template && ev.template.status !== 'approved';
            return (
              <div key={ev.key} className="grid gap-3 py-3 sm:grid-cols-[1fr_16rem_auto] sm:items-center">
                <div>
                  <div className="font-medium text-slate-800">{ev.label}</div>
                  <div className="text-xs text-slate-500">Fills in: {ev.values.map((v) => VALUE_LABELS[v] ?? v).join(', ')}</div>
                  {tpl && <p className="mt-1 line-clamp-2 text-xs text-slate-600"><TemplateText body={tpl.body} /></p>}
                  {notApproved && <p className="mt-1 text-xs text-red-600">This template is not approved by Meta yet, so these messages fail.</p>}
                </div>
                <Select value={ev.template?.id ?? ''} onChange={(e) => auto.mutate({ event: ev.key, templateId: e.target.value || null, enabled: ev.enabled && !!e.target.value })}>
                  <option value="">No template</option>
                  {data.templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.language})</option>)}
                </Select>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 rounded border-slate-300" checked={ev.enabled} disabled={!ev.template} onChange={(e) => auto.mutate({ event: ev.key, enabled: e.target.checked })} />
                  On
                </label>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
