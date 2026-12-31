import { useState } from 'react';
import { INDIAN_STATES, KERALA_DISTRICTS } from '../../lib/ops';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, X } from 'lucide-react';
import { Button, ErrorText, Field, Input, Select, cx } from '../../components/ui';
import { ApiError, patch, post } from '../../lib/api';
import { useCan, useMe } from '../../lib/auth';
import {
  fromLocalInput, productLabel, ROOF_TYPES, SEGMENTS, SUBSIDIES, SYSTEM_TYPES, toLocalInput, useSalesMeta, INTENT_STYLE, type Intent, type Lead,
} from '../../lib/sales';
import CustomFieldInput, { toFormValue } from './CustomFieldInput';
import { ConsumerNumberField, consumerDigits } from '../../components/kseb';
import { brandsForKind, notInList, withCurrent } from '../../lib/sku-lists';
import { locationText, readLocation, SiteLocationInput, type SiteLocation } from '../../components/location';

type Form = {
  name: string; dial: string; phone: string; altPhone: string; email: string; sourceId: string; intent: Intent;
  segment: string; systemType: string; capacityKw: string; roofType: string; panelProductId: string; inverterProductId: string; panelBrand: string; inverterBrand: string; batteryBrand: string;
  city: string; regionId: string; address: string; pincode: string; consumerNumber: string; state: string; district: string; location: string;
  monthlyBill: string; monthlyUnits: string; subsidy: string; loanNeeded: '' | 'yes' | 'no'; estimatedValue: string; requirement: string; gstCategory: string; gstin: string;
  assignedToId: string; telecallerId: string; managerId: string; remark: string; nextFollowUpAt: string;
};

/** Country codes offered for the phone number. India numbers are saved without +91, as before. */
const DIALS = [
  ['+91', 'India'], ['+971', 'UAE'], ['+966', 'Saudi Arabia'], ['+974', 'Qatar'], ['+968', 'Oman'], ['+965', 'Kuwait'], ['+973', 'Bahrain'],
  ['+977', 'Nepal'], ['+94', 'Sri Lanka'], ['+880', 'Bangladesh'], ['+65', 'Singapore'], ['+44', 'UK'], ['+1', 'USA / Canada'],
] as const;

function splitPhone(p?: string | null) {
  if (!p) return { dial: '+91', phone: '' };
  if (!p.startsWith('+')) return { dial: '+91', phone: p };
  const d = [...DIALS].sort((a, b) => b[0].length - a[0].length).find(([c]) => p.startsWith(c));
  return d ? { dial: d[0], phone: p.slice(d[0].length) } : { dial: '+91', phone: p };
}
const joinPhone = (dial: string, phone: string) => {
  const digits = phone.replace(/[^\d]/g, '');
  if (phone.trim().startsWith('+')) return phone.trim();
  return dial === '+91' ? digits : dial + digits;
};

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const fromLead = (l?: Lead): Form => ({
  name: s(l?.name), ...splitPhone(l?.phone), altPhone: s(l?.altPhone), email: s(l?.email), sourceId: s(l?.sourceId), intent: l?.intent ?? 'WARM',
  segment: l ? s(l.segment) : 'Residential', systemType: l ? s(l.systemType) : 'On-grid', capacityKw: s(l?.capacityKw), roofType: s(l?.roofType),
  panelProductId: s(l?.panelProductId), inverterProductId: s(l?.inverterProductId), panelBrand: s(l?.panelBrand), inverterBrand: s(l?.inverterBrand), batteryBrand: s(l?.batteryBrand),
  city: s(l?.city), regionId: s(l?.regionId), address: s(l?.address), pincode: s(l?.pincode), consumerNumber: s(l?.consumerNumber),
  state: l ? s(l.state) : 'Kerala', district: s(l?.district), location: locationText(l as Partial<SiteLocation> | undefined),
  monthlyBill: s(l?.monthlyBill), monthlyUnits: s(l?.monthlyUnits), subsidy: s(l?.subsidy), loanNeeded: l?.loanNeeded == null ? '' : l.loanNeeded ? 'yes' : 'no',
  estimatedValue: s(l?.estimatedValue), requirement: s(l?.requirement), gstCategory: s(l?.gstCategory), gstin: s(l?.gstin),
  assignedToId: 'auto', telecallerId: '', managerId: '', remark: '', nextFollowUpAt: toLocalInput(l?.nextFollowUpAt ?? null),
});

const STEPS = [
  { title: 'Contact', hint: 'Name, phone, intent' },
  { title: 'Site & system', hint: 'Segment, roof, location' },
  { title: 'Energy & finance', hint: 'Bill, subsidy, loan' },
  { title: 'Assignment', hint: 'Team and remark' },
];

/** Add a new lead in four steps, or edit an existing one's details (any step, saved at once). */
export default function LeadForm({ lead, onClose, onSaved, startStep = 0 }: { lead?: Lead; onClose: () => void; onSaved: (l: Lead) => void; startStep?: number }) {
  const qc = useQueryClient();
  const can = useCan();
  const { data: me } = useMe();
  const { data: meta } = useSalesMeta();
  const [form, setForm] = useState<Form>(() => fromLead(lead));
  const [step, setStep] = useState(startStep);
  const [stepError, setStepError] = useState('');
  const [duplicate, setDuplicate] = useState<{ code: string } | null>(null);
  const [custom, setCustom] = useState<Record<string, string | boolean>>(() => Object.fromEntries(Object.entries(lead?.custom ?? {}).map(([k, v]) => [k, toFormValue(v)])));
  const fields = (meta?.fields ?? []).filter((f) => f.type !== 'CALCULATED');
  const editing = !!lead;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { setStepError(''); setForm({ ...form, [k]: e.target.value }); };
  const last = step === STEPS.length - 1;

  const save = useMutation({
    mutationFn: (allowDuplicate: boolean) => {
      const opt = (v: string) => v.trim() || null;
      const n = (v: string) => (v.trim() === '' ? null : Number(v));
      const body: Record<string, unknown> = {
        name: form.name, phone: joinPhone(form.dial, form.phone), altPhone: opt(form.altPhone), email: opt(form.email), sourceId: form.sourceId || null, intent: form.intent,
        segment: opt(form.segment), systemType: opt(form.systemType), capacityKw: n(form.capacityKw), roofType: opt(form.roofType),
        panelProductId: form.panelProductId || null, inverterProductId: form.inverterProductId || null,
        panelBrand: form.panelBrand || null, inverterBrand: form.inverterBrand || null, batteryBrand: form.batteryBrand || null,
        city: opt(form.city), regionId: form.regionId || null, address: opt(form.address), pincode: opt(form.pincode), state: opt(form.state), district: opt(form.district),
        consumerNumber: consumerDigits(form.consumerNumber) || null,
        monthlyBill: n(form.monthlyBill), monthlyUnits: n(form.monthlyUnits), subsidy: opt(form.subsidy), loanNeeded: form.loanNeeded === '' ? null : form.loanNeeded === 'yes',
        estimatedValue: n(form.estimatedValue), requirement: opt(form.requirement), gstCategory: form.gstCategory || null, gstin: opt(form.gstin),
        nextFollowUpAt: fromLocalInput(form.nextFollowUpAt),
      };
      // Sent only when changed, so a point pinned at a visit check-in is not wiped by an unrelated edit.
      const loc = readLocation(form.location);
      if (typeof loc !== 'string' && form.location.trim() !== locationText(lead as Partial<SiteLocation> | undefined).trim()) Object.assign(body, loc);
      if (fields.length) {
        body.custom = Object.fromEntries(fields.map((f) => {
          const v = custom[f.key];
          return [f.key, f.type === 'CHECKBOX' ? v === true : typeof v === 'string' && v.trim() ? v.trim() : null];
        }));
      }
      if (editing) return patch<Lead>(`/sales/leads/${lead!.id}`, body);
      if (form.assignedToId !== 'auto') body.assignedToId = form.assignedToId === 'none' ? null : form.assignedToId;
      if (form.telecallerId) body.telecallerId = form.telecallerId;
      if (form.managerId) body.managerId = form.managerId;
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
      if (e instanceof ApiError && e.status === 409 && !editing) { setDuplicate({ code: e.message.split(': ')[1] ?? '' }); setStep(0); }
    },
  });

  /** What must be right before leaving a step. */
  function problem(i: number) {
    if (i === 0) {
      if (!form.name.trim()) return 'Enter the customer name';
      if (form.phone.replace(/\D/g, '').length < 6) return 'Enter the phone number';
    }
    if (i === 1 && form.capacityKw && !(Number(form.capacityKw) > 0)) return 'Capacity should be a number of kW, like 3';
    if (i === 1 && form.consumerNumber.trim() && !/^\d{6,16}$/.test(consumerDigits(form.consumerNumber))) return 'The KSEB consumer number should be 6 to 16 digits';
    if (i === 1 && typeof readLocation(form.location) === 'string') return readLocation(form.location) as string;
    if (i === 2 && form.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/i.test(form.gstin.trim())) return 'GSTIN should be 15 letters and digits';
    return '';
  }
  function goTo(i: number) {
    // Moving forward checks every step on the way; going back is always allowed.
    for (let j = step; j < i; j++) { const p = problem(j); if (p) { setStep(j); setStepError(p); return; } }
    setStepError('');
    setStep(i);
  }
  function submit(allowDuplicate = false) {
    for (let j = 0; j < STEPS.length; j++) { const p = problem(j); if (p) { setStep(j); setStepError(p); return; } }
    save.mutate(allowDuplicate);
  }

  const initials = form.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || 'NL';
  const panel = meta?.panels.find((p) => p.id === form.panelProductId);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-2 sm:p-8" onMouseDown={onClose}>
      <div className="flex w-full max-w-5xl overflow-hidden rounded-2xl bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={editing ? `Edit ${lead!.code}` : 'Add lead'}>
        {/* Left: steps and preview */}
        <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200/80 bg-slate-50 p-6 text-slate-700 md:flex">
          <h2 className="text-xl font-semibold text-slate-900">{editing ? `Edit ${lead!.code}` : 'Add lead'}</h2>
          <p className="mt-1.5 text-sm text-slate-500">{editing ? 'Change any step, then save.' : 'Capture a new lead with contact, site, energy and team details.'}</p>
          <ol className="mt-6 space-y-2">
            {STEPS.map((st, i) => (
              <li key={st.title}>
                <button type="button" onClick={() => goTo(i)} className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition', i === step ? 'bg-white shadow-sm ring-1 ring-slate-200' : 'hover:bg-white/70')}>
                  <span className={cx('grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold', i === step ? 'bg-brand-600 text-white' : i < step ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-500')}>
                    {i < step ? <Check className="size-4" /> : i + 1}
                  </span>
                  <span><span className={cx('block text-sm font-medium', i === step ? 'text-slate-900' : 'text-slate-600')}>{st.title}</span><span className="block text-xs text-slate-500">{st.hint}</span></span>
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-auto rounded-xl border border-slate-200/80 bg-white p-4 text-slate-800">
            <div className="text-xs font-medium text-slate-500">Lead preview</div>
            <div className="mt-2 flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">{initials}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">{form.name.trim() || 'New lead'}</div>
                <div className="truncate text-xs text-slate-500">{form.phone.trim() ? `${form.dial} ${form.phone.trim()}` : 'No phone yet'}</div>
              </div>
              <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', INTENT_STYLE[form.intent])}>{form.intent[0] + form.intent.slice(1).toLowerCase()}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {[form.segment, form.capacityKw && `${form.capacityKw} kW`, form.systemType, panel?.brand].filter(Boolean).map((t) => (
                <span key={String(t)} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">{t}</span>
              ))}
            </div>
          </div>
        </aside>

        {/* Right: the step */}
        <section className="flex min-h-[560px] min-w-0 flex-1 flex-col">
          <header className="flex items-start justify-between gap-4 px-6 pt-5">
            <div>
              <div className="text-xs font-medium text-slate-500">Step {step + 1} of {STEPS.length}</div>
              <h3 className="text-lg font-semibold text-slate-900">{STEPS[step].title}</h3>
            </div>
            <button onClick={onClose} className="grid size-9 place-items-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200" aria-label="Close"><X className="size-4" /></button>
          </header>
          <div className="mt-4 grid grid-cols-4 gap-2 px-6">
            {STEPS.map((st, i) => <div key={st.title} className={cx('h-1 rounded-full', i <= step ? 'bg-brand-500' : 'bg-slate-200')} />)}
          </div>

          <div className="min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-6 py-5">
            {step === 0 && (
              <>
                <Field label="Customer name *"><Input autoFocus value={form.name} onChange={set('name')} placeholder="Customer name" /></Field>
                <Field label="Phone *">
                  <div className="flex gap-2">
                    <div className="w-36 shrink-0 sm:w-44">
                      <Select aria-label="Country code" value={form.dial} onChange={set('dial')}>
                        {DIALS.map(([c, n]) => <option key={c} value={c}>{c} {n}</option>)}
                      </Select>
                    </div>
                    <div className="min-w-0 flex-1">
                      <Input type="tel" value={form.phone} onChange={(e) => { setDuplicate(null); set('phone')(e); }} placeholder="e.g. 9876543210" />
                    </div>
                  </div>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Alternate phone"><Input type="tel" value={form.altPhone} onChange={set('altPhone')} /></Field>
                  <Field label="Email"><Input type="email" value={form.email} onChange={set('email')} /></Field>
                </div>
                <Field label="Lead source">
                  <Select value={form.sourceId} onChange={set('sourceId')}>
                    <option value="">Select source</option>
                    {meta?.sources.filter((x) => x.active || x.id === form.sourceId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </Select>
                </Field>
                <Field label="Intent">
                  <div className="grid grid-cols-3 gap-2">
                    {(['HOT', 'WARM', 'COLD'] as Intent[]).map((i) => (
                      <button key={i} type="button" onClick={() => setForm({ ...form, intent: i })}
                        className={cx('rounded-xl border py-2.5 text-sm font-medium transition', form.intent === i ? cx(INTENT_STYLE[i], 'border-transparent ring-1') : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
                        {i[0] + i.slice(1).toLowerCase()}
                      </button>
                    ))}
                  </div>
                </Field>
              </>
            )}

            {step === 1 && (
              <>
                <Field label="Connection type (segment)">
                  <Chips options={SEGMENTS} value={form.segment} onChange={(v) => setForm({ ...form, segment: v })} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="System type">
                    <Chips options={SYSTEM_TYPES} value={form.systemType} onChange={(v) => setForm({ ...form, systemType: v })} />
                  </Field>
                  <Field label="System capacity (kW)" hint="What the customer is looking at">
                    <Input type="number" min={0} step="0.1" value={form.capacityKw} onChange={set('capacityKw')} placeholder="e.g. 3" />
                  </Field>
                </div>
                <Field label="Roof type">
                  <Chips options={ROOF_TYPES} value={form.roofType} onChange={(v) => setForm({ ...form, roofType: v })} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <BrandPick label="Panel brand" kind="panel" value={form.panelBrand} original={lead?.panelBrand} onChange={(v) => setForm({ ...form, panelBrand: v, panelProductId: productFits(meta?.panels, form.panelProductId, v) ? form.panelProductId : '' })} />
                  <ProductPick label="Panel" none={'Mark products as "Panel" in Products to pick them here'} products={meta?.panels} brand={form.panelBrand} value={form.panelProductId}
                    onChange={(id, b) => setForm({ ...form, panelProductId: id, panelBrand: b ?? form.panelBrand })} />
                  <BrandPick label="Inverter brand" kind="inverter" value={form.inverterBrand} original={lead?.inverterBrand} onChange={(v) => setForm({ ...form, inverterBrand: v, inverterProductId: productFits(meta?.inverters, form.inverterProductId, v) ? form.inverterProductId : '' })} />
                  <ProductPick label="Inverter" none={'Mark products as "Inverter" in Products to pick them here'} products={meta?.inverters} brand={form.inverterBrand} value={form.inverterProductId}
                    onChange={(id, b) => setForm({ ...form, inverterProductId: id, inverterBrand: b ?? form.inverterBrand })} />
                  {(form.systemType !== 'On-grid' || form.batteryBrand) && (
                    <BrandPick label="Battery brand" kind="battery" value={form.batteryBrand} original={lead?.batteryBrand} onChange={(v) => setForm({ ...form, batteryBrand: v })} />
                  )}
                </div>
                <ConsumerNumberField value={form.consumerNumber} onChange={(v) => { setStepError(''); setForm({ ...form, consumerNumber: v }); }} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="City / town"><Input value={form.city} onChange={set('city')} /></Field>
                  <Field label="Region">
                    <Select value={form.regionId} onChange={set('regionId')}>
                      <option value="">—</option>
                      {meta?.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Address"><Input value={form.address} onChange={set('address')} /></Field>
                  <Field label="PIN code"><Input value={form.pincode} onChange={set('pincode')} /></Field>
                  <Field label="District"><Input list="lead-districts" value={form.district} onChange={set('district')} /></Field>
                  <Field label="State"><Input list="lead-states" value={form.state} onChange={set('state')} /></Field>
                </div>
                <Field label="Site location" hint="Saved with the lead and passed to the project, so field staff, the service team and AMC can open it on a map.">
                  <SiteLocationInput value={form.location} onChange={(v) => { setStepError(''); setForm({ ...form, location: v }); }} />
                </Field>
                <datalist id="lead-states">{INDIAN_STATES.map((x) => <option key={x} value={x} />)}</datalist>
                <datalist id="lead-districts">{KERALA_DISTRICTS.map((x) => <option key={x} value={x} />)}</datalist>
              </>
            )}

            {step === 2 && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Monthly electricity bill (₹)"><Input type="number" min={0} value={form.monthlyBill} onChange={set('monthlyBill')} placeholder="e.g. 2000" /></Field>
                  <Field label="Monthly units (kWh)" hint="From the bill, if known"><Input type="number" min={0} value={form.monthlyUnits} onChange={set('monthlyUnits')} /></Field>
                </div>
                <Field label="Subsidy">
                  <Chips options={SUBSIDIES} value={form.subsidy} onChange={(v) => setForm({ ...form, subsidy: v })} />
                </Field>
                <Field label="Loan needed?">
                  <Chips options={['Yes', 'No']} value={form.loanNeeded === 'yes' ? 'Yes' : form.loanNeeded === 'no' ? 'No' : ''} onChange={(v) => setForm({ ...form, loanNeeded: v === 'Yes' ? 'yes' : v === 'No' ? 'no' : '' })} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Estimated value (₹)"><Input type="number" min={0} value={form.estimatedValue} onChange={set('estimatedValue')} /></Field>
                  <Field label="Requirement" hint="Anything else the customer wants"><Input value={form.requirement} onChange={set('requirement')} /></Field>
                  <Field label="GST category">
                    <Select value={form.gstCategory} onChange={set('gstCategory')}>
                      <option value="">Select category…</option>
                      {meta?.gstCategories.map((g) => <option key={g}>{g}</option>)}
                    </Select>
                  </Field>
                  <Field label="Customer GSTIN" hint="Only for registered businesses"><Input value={form.gstin} onChange={set('gstin')} placeholder="e.g. 32ABCDE1234F1Z5" /></Field>
                </div>
                {fields.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">More details</h4>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {fields.map((f) => <CustomFieldInput key={f.id} field={f} value={custom[f.key]} onChange={(v) => setCustom({ ...custom, [f.key]: v })} />)}
                    </div>
                  </div>
                )}
              </>
            )}

            {step === 3 && (
              <>
                {!editing && (
                  <Field label="Sales executive">
                    {can('leads.assign') ? (
                      <Select value={form.assignedToId} onChange={set('assignedToId')}>
                        <option value="auto">Automatic (assignment rules)</option>
                        <option value="none">Nobody for now</option>
                        {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </Select>
                    ) : <Input disabled value={`${me?.name} (you)`} />}
                  </Field>
                )}
                {!editing && can('leads.assign') && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Telecaller" hint="Who calls the customer">
                      <Select value={form.telecallerId} onChange={set('telecallerId')}>
                        <option value="">Nobody for now</option>
                        {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </Select>
                    </Field>
                    <Field label="Manager" hint="Who looks after the deal">
                      <Select value={form.managerId} onChange={set('managerId')}>
                        <option value="">Nobody for now</option>
                        {meta?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </Select>
                    </Field>
                  </div>
                )}
                <Field label="Next follow-up"><Input type="datetime-local" value={form.nextFollowUpAt} onChange={set('nextFollowUpAt')} /></Field>
                {!editing && (
                  <Field label="First remark">
                    <textarea rows={3} value={form.remark} onChange={set('remark')} placeholder="e.g. Called from the website form, wants a site visit"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
                  </Field>
                )}
                {editing && <p className="text-sm text-slate-500">Reassign the lead from its page. Remarks are added with Log call or Add note.</p>}
              </>
            )}

            {stepError && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{stepError}</p>}
            {duplicate && (
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                A lead with this phone already exists{duplicate.code && `: ${duplicate.code}`}. Check it first, or add this one anyway.
              </p>
            )}
            {!(save.error instanceof ApiError && save.error.status === 409) && <ErrorText error={save.error} />}
          </div>

          <footer className="flex items-center justify-between gap-2 border-t border-slate-200 px-6 py-4">
            <div>{step > 0 && <Button variant="secondary" onClick={() => goTo(step - 1)}>Back</Button>}</div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              {editing && !last && <Button variant="secondary" loading={save.isPending} onClick={() => submit()}>Save changes</Button>}
              {!last ? <Button onClick={() => goTo(step + 1)}>Next</Button>
                : duplicate ? <Button loading={save.isPending} onClick={() => submit(true)}>Add anyway</Button>
                : <Button loading={save.isPending} onClick={() => submit()}>{editing ? 'Save changes' : 'Add lead'}</Button>}
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}

/** Pick one of a few choices; clicking the chosen one again clears it. */
function Chips({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  const extra = value && !options.includes(value) ? [value] : [];
  return (
    <div className="flex flex-wrap gap-2">
      {[...options, ...extra].map((o) => (
        <button key={o} type="button" onClick={() => onChange(value === o ? '' : o)} aria-pressed={value === o}
          className={cx('rounded-lg border px-3 py-2 text-sm transition', value === o ? 'border-brand-300 bg-brand-50 font-medium text-brand-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50')}>
          {o}
        </button>
      ))}
    </div>
  );
}

type SystemProductOption = NonNullable<ReturnType<typeof useSalesMeta>['data']>['panels'][number];
const sameText = (a: string | null | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();
const productFits = (list: SystemProductOption[] | undefined, id: string, brand: string) => !id || !brand || sameText(list?.find((p) => p.id === id)?.brand, brand);

/** A brand from the company's SKU brand list, narrowed to the ones that make this kind of equipment. */
function BrandPick({ label, kind, value, original, onChange }: { label: string; kind: 'panel' | 'inverter' | 'battery'; value: string; original?: string | null; onChange: (v: string) => void }) {
  const { data: meta } = useSalesMeta();
  const fitting = brandsForKind(meta?.skuBrands ?? [], kind);
  const options = withCurrent(fitting, value || original);
  return (
    <Field label={label} hint={meta && !meta.skuBrands.length ? 'Add brands under Inventory settings' : notInList(fitting, value) ? 'No longer in the brand list' : undefined}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any brand</option>
        {options.map((b) => <option key={b}>{b}</option>)}
      </Select>
    </Field>
  );
}

/** The exact product, narrowed to the chosen brand; picking one fills in its brand when that brand is listed. */
function ProductPick({ label, none, products, brand, value, onChange }: { label: string; none: string; products?: SystemProductOption[]; brand: string; value: string; onChange: (id: string, brand?: string) => void }) {
  const { data: meta } = useSalesMeta();
  const all = products ?? [];
  const ofBrand = brand ? all.filter((p) => sameText(p.brand, brand) || p.id === value) : all;
  const shown = ofBrand.length ? ofBrand : all;
  const hint = meta && !all.length ? none : brand && !ofBrand.length ? 'No products of this brand yet: showing all' : undefined;
  return (
    <Field label={label} hint={hint}>
      <Select value={value} onChange={(e) => {
        const p = all.find((x) => x.id === e.target.value);
        const listed = p?.brand ? meta?.skuBrands.find((b) => sameText(p.brand, b.name))?.name : undefined;
        onChange(e.target.value, listed);
      }}>
        <option value="">Not selected</option>
        {shown.map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}
      </Select>
    </Field>
  );
}
