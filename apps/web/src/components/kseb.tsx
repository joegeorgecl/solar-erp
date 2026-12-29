import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { get } from '../lib/api';
import { cx, Field, Input } from './ui';

export interface KsebSection { code: string; name: string }

/** The company's KSEB section list (about 750 rows), fetched once and kept. */
export function useKsebSections() {
  return useQuery({ queryKey: ['kseb-sections'], queryFn: () => get<KsebSection[]>('/sales/kseb-sections'), staleTime: 30 * 60_000 });
}

export const consumerDigits = (v: string | null | undefined) => (v ?? '').replace(/[\s-]/g, '');

/** What the consumer number says about its section. The section code is digits 3 to 6. */
export function sectionFor(number: string | null | undefined, list: KsebSection[] | undefined) {
  const digits = consumerDigits(number);
  if (!digits) return { state: 'empty' as const };
  if (!/^\d+$/.test(digits)) return { state: 'bad' as const, message: 'Only digits, please' };
  if (digits.length < 6) return { state: 'short' as const, message: 'Keep typing: the section is digits 3 to 6' };
  const code = digits.slice(2, 6);
  if (!list) return { state: 'loading' as const, code };
  const hit = list.find((s) => s.code === code);
  const lengthNote = digits.length !== 13 ? `${digits.length} digits; KSEB numbers usually have 13` : undefined;
  if (!hit) return { state: 'unknown' as const, code, message: `Section ${code} is not in the KSEB list. Check the number.`, lengthNote };
  return { state: 'ok' as const, code, name: hit.name, lengthNote };
}

/** Consumer number input with the section name shown beside it as you type, so it can be checked on the spot. */
export function ConsumerNumberField({ value, onChange, label = 'KSEB consumer number' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const { data: list } = useKsebSections();
  const s = sectionFor(value, list);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={label} hint={'lengthNote' in s && s.lengthNote ? s.lengthNote : 'Printed on the electricity bill'}>
        <Input inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. 1155560123456" />
      </Field>
      <Field label="KSEB section" hint={s.state === 'ok' ? `Section code ${s.code}` : undefined}>
        <SectionBox value={value} />
      </Field>
    </div>
  );
}

/** Read-only box with the section name (or why there isn't one). */
export function SectionBox({ value, compact }: { value: string | null | undefined; compact?: boolean }) {
  const { data: list } = useKsebSections();
  const s = sectionFor(value, list);
  const tone = s.state === 'ok' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : s.state === 'unknown' || s.state === 'bad' ? 'border-red-300 bg-red-50 text-red-800' : 'border-slate-200 bg-slate-50 text-slate-500';
  const text = s.state === 'ok' ? s.name : s.state === 'empty' ? 'Shows when the number is typed' : s.state === 'loading' ? 'Looking up…' : s.message;
  return (
    <div role="status" aria-label="KSEB section" className={cx('flex items-center gap-2 rounded-lg border text-sm', compact ? 'px-2 py-1' : 'min-h-[38px] px-3 py-2', tone)}>
      {s.state === 'ok' && <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />}
      {(s.state === 'unknown' || s.state === 'bad') && <AlertTriangle className="size-4 shrink-0" />}
      <span className={cx(s.state === 'ok' && 'font-semibold')}>{text}</span>
    </div>
  );
}
