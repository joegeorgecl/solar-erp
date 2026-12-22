// Period presets shared by the performance pages. Dates are in the browser's zone, which is the company's for its staff.

export type Period = 'today' | 'week' | 'month' | 'last-month' | 'year' | 'custom';

export const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'year', label: 'This year' },
  { key: 'custom', label: 'Custom' },
];

/** Start (inclusive) and end (exclusive) of a period. Weeks start on Monday. */
export function periodRange(p: Period, custom?: { from: string; to: string }): { from: Date; to: Date } {
  const now = new Date();
  const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  switch (p) {
    case 'today': return { from: d0, to: addDays(d0, 1) };
    case 'week': { const s = addDays(d0, -((d0.getDay() + 6) % 7)); return { from: s, to: addDays(s, 7) }; }
    case 'last-month': return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 1) };
    case 'year': return { from: new Date(now.getFullYear(), 0, 1), to: new Date(now.getFullYear() + 1, 0, 1) };
    case 'custom': {
      const f = custom?.from ? new Date(custom.from + 'T00:00:00') : d0;
      const t = custom?.to ? addDays(new Date(custom.to + 'T00:00:00'), 1) : addDays(d0, 1);
      return { from: f, to: t };
    }
    default: return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
  }
}

/** Indian financial year (April to March) containing a date: its starting year. */
export const fyOf = (d = new Date()) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
export const fyLabel = (fy: number) => `FY ${String(fy).slice(2)}-${String(fy + 1).slice(2)}`;
export const monthLabel = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short' });

/** "₹1.2L", "₹3.4Cr": short rupee amounts for cards and charts. */
export function lakh(n: number) {
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')}Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')}L`;
  return '₹' + Math.round(n).toLocaleString('en-IN');
}
