import { cx } from './ui';

export type SerialStatus = 'IN_STOCK' | 'DISPATCHED' | 'RETURNED' | 'DAMAGED' | 'WRITTEN_OFF';

export const SERIAL_STATUS: Record<SerialStatus, { label: string; color: 'gray' | 'green' | 'red' | 'amber' | 'brand' }> = {
  IN_STOCK: { label: 'In stock', color: 'green' },
  DISPATCHED: { label: 'At site', color: 'brand' },
  RETURNED: { label: 'Back, to check', color: 'amber' },
  DAMAGED: { label: 'Damaged', color: 'red' },
  WRITTEN_OFF: { label: 'Written off', color: 'gray' },
};

/** Serial numbers typed or scanned one per line (commas and spaces between them work too). */
export function splitSerials(text: string): string[] {
  return text.split(/[\n,;\t]+|\s{2,}/).map((s) => s.trim().toUpperCase()).filter(Boolean);
}

/**
 * A box for serial numbers. A barcode scanner types a serial and presses Enter, so scanning
 * unit after unit fills one line each. `need` is how many there must be; `optional` relaxes that.
 */
export function SerialBox({ value, onChange, need, optional, label }: { value: string; onChange: (v: string) => void; need: number; optional?: boolean; label: string }) {
  const list = splitSerials(value);
  const dup = list.find((s, i) => list.indexOf(s) !== i);
  const whole = Number.isInteger(need);
  const ok = !dup && whole && (optional ? list.length <= need : list.length === need);
  return (
    <div>
      <textarea rows={Math.min(6, Math.max(2, list.length + 1))} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={optional ? 'Serial numbers, one per line (optional)' : 'Scan or type the serial numbers, one per line'}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs uppercase shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
      <div className={cx('mt-0.5 text-xs', ok ? 'text-slate-500' : 'text-amber-700')}>
        {!whole ? 'Serial-numbered items move in whole units' : dup ? `${dup} is entered twice` : `${list.length} of ${need}${optional ? ' (optional)' : ''}`}
      </div>
    </div>
  );
}

/** True when the box is filled the way the server will accept. */
export function serialsOk(text: string, need: number, optional?: boolean) {
  const list = splitSerials(text);
  if (list.some((s, i) => list.indexOf(s) !== i)) return false;
  if (optional) return list.length <= need;
  return Number.isInteger(need) && list.length === need;
}
