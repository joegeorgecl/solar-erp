import { Prisma } from '@prisma/client';

/**
 * Money columns come back from Prisma as Decimal objects, which JSON turns into strings.
 * This turns them into plain numbers (safe for rupee amounts) so the browser gets numbers.
 */
export function plain<T>(value: T): T {
  if (value instanceof Prisma.Decimal) return value.toNumber() as T;
  if (Array.isArray(value)) return value.map(plain) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = plain(v);
    return out as T;
  }
  return value;
}

/** Round to paise. */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
