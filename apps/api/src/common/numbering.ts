import { dayKey } from './dates';

type Db = {
  counter: {
    upsert(args: any): Promise<{ value: number; prefix: string | null; padding: number }>;
  };
};

/** Document series a company can number. Add new ones here. */
export const SERIES: { key: string; label: string; defaultPrefix: string }[] = [
  { key: 'lead', label: 'Leads', defaultPrefix: 'LD-' },
  { key: 'quote', label: 'Quotes', defaultPrefix: 'QT-' },
  { key: 'customer', label: 'Customer codes', defaultPrefix: 'CU-' },
  { key: 'project', label: 'Projects', defaultPrefix: 'PR-' },
  { key: 'item', label: 'Item codes (SKU)', defaultPrefix: 'IT-' },
  { key: 'po', label: 'Purchase orders', defaultPrefix: 'PO-' },
  { key: 'dispatch', label: 'Dispatch notes', defaultPrefix: 'DC-' },
  { key: 'receipt', label: 'Goods received without a PO', defaultPrefix: 'GR-' },
  { key: 'route', label: 'Delivery routes', defaultPrefix: 'RT-' },
  { key: 'amc', label: 'AMC contracts', defaultPrefix: 'AMC-' },
  { key: 'ticket', label: 'Service tickets', defaultPrefix: 'TK-' },
  { key: 'work_order', label: 'Work orders', defaultPrefix: 'WO-' },
];

/**
 * Builds a document number such as "QT/26-27/0007".
 * Prefix tokens: {YYYY} year, {YY} short year, {FY} Indian financial year (April to March), {MM} month.
 */
export function formatCode(prefix: string, padding: number, n: number, tz: string, at = new Date()) {
  const [y, m] = dayKey(tz, at).split('-').map(Number);
  const fyStart = m >= 4 ? y : y - 1;
  const fy = `${String(fyStart).slice(2)}-${String(fyStart + 1).slice(2)}`;
  const p = prefix
    .replaceAll('{YYYY}', String(y))
    .replaceAll('{YY}', String(y).slice(2))
    .replaceAll('{FY}', fy)
    .replaceAll('{MM}', String(m).padStart(2, '0'));
  return p + String(n).padStart(padding, '0');
}

/** Takes the next number in a series and formats it with the company's prefix. */
export async function nextCode(db: Db, companyId: string, key: string, tz: string) {
  const c = await db.counter.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value: 1 },
    update: { value: { increment: 1 } },
  });
  const def = SERIES.find((s) => s.key === key)?.defaultPrefix ?? `${key.toUpperCase()}-`;
  return formatCode(c.prefix ?? def, c.padding, c.value, tz);
}
