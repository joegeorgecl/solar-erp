import { BadRequestException } from '@nestjs/common';
import { SubsidyScheme } from '@prisma/client';
import { Tx } from '../prisma/prisma.service';

/** One band of a subsidy: rupees per kW for capacity up to `uptoKw` (bands are read in order). */
export interface Slab {
  uptoKw: number;
  perKw: number;
}

export function checkSlabs(slabs: Slab[]) {
  let last = 0;
  for (const s of slabs) {
    if (!(s.uptoKw > last)) throw new BadRequestException('Each band must go higher than the one before it');
    if (!(s.perKw >= 0)) throw new BadRequestException('Rupees per kW cannot be negative');
    last = s.uptoKw;
  }
  return slabs.map((s) => ({ uptoKw: s.uptoKw, perKw: s.perKw }));
}

/**
 * What a scheme pays for a system of `kw`: each band pays its rate for the kW that fall in it,
 * nothing above the scheme's maximum kW or the last band, capped at the scheme's maximum amount.
 * e.g. PM Surya Ghar: [{uptoKw: 2, perKw: 30000}, {uptoKw: 3, perKw: 18000}], max ₹78,000.
 */
export function subsidyFor(scheme: Pick<SubsidyScheme, 'slabs' | 'maxAmount' | 'maxKw'>, kw: number | null | undefined) {
  if (!kw || kw <= 0) return 0;
  const cap = scheme.maxKw ? Math.min(kw, scheme.maxKw.toNumber()) : kw;
  let from = 0;
  let total = 0;
  for (const s of scheme.slabs as unknown as Slab[]) {
    if (cap <= from) break;
    total += (Math.min(cap, s.uptoKw) - from) * s.perKw;
    from = s.uptoKw;
  }
  if (scheme.maxAmount) total = Math.min(total, scheme.maxAmount.toNumber());
  return Math.round(total);
}

/** The current quota period of a scheme, as [start, end) dates; null when the scheme has no limit. */
export function quotaWindow(period: string | null, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  if (period === 'month') return [new Date(Date.UTC(y, m, 1)), new Date(Date.UTC(y, m + 1, 1))] as const;
  if (period === 'quarter') { const q = Math.floor(m / 3) * 3; return [new Date(Date.UTC(y, q, 1)), new Date(Date.UTC(y, q + 3, 1))] as const; }
  if (period === 'year') {
    // Indian financial year: April to March.
    const fy = m >= 3 ? y : y - 1;
    return [new Date(Date.UTC(fy, 3, 1)), new Date(Date.UTC(fy + 1, 3, 1))] as const;
  }
  return null;
}

/** How many projects use the scheme in its current period, and whether one more fits. */
export async function quotaUse(tx: Tx, scheme: Pick<SubsidyScheme, 'id' | 'quotaPeriod' | 'quotaCount'>, exceptProjectId?: string) {
  const win = quotaWindow(scheme.quotaPeriod);
  if (!win || scheme.quotaCount == null) return { used: null, limit: null, full: false, from: null, to: null };
  const used = await tx.project.count({
    where: { subsidySchemeId: scheme.id, status: { not: 'CANCELLED' }, startDate: { gte: win[0], lt: win[1] }, ...(exceptProjectId && { id: { not: exceptProjectId } }) },
  });
  return { used, limit: scheme.quotaCount, full: used >= scheme.quotaCount, from: win[0], to: win[1] };
}

/** A starting catalog and scheme for a company that has none yet (they can rename, retire or add to them). */
const DEFAULT_DOC_TYPES: [string, string][] = [
  ['Aadhaar card', 'Customer'],
  ['Latest electricity bill', 'Customer'],
  ['Ownership proof (tax receipt / deed)', 'Customer'],
  ['Passport-size photo', 'Customer'],
  ['Cancelled cheque / bank passbook', 'Customer'],
  ['Feasibility application', 'KSEB'],
  ['Feasibility approval', 'KSEB'],
  ['Net-meter agreement', 'KSEB'],
  ['Work completion report', 'KSEB'],
  ['Synchronisation / commissioning report', 'KSEB'],
  ['National portal registration', 'MNRE'],
  ['Subsidy claim', 'MNRE'],
  ['Loan sanction letter', 'Bank'],
];

export async function ensureDocsDefaults(tx: Tx, companyId: string) {
  const [types, schemes] = await Promise.all([tx.docType.count(), tx.subsidyScheme.count()]);
  if (!types) await tx.docType.createMany({ data: DEFAULT_DOC_TYPES.map(([name, authority]) => ({ companyId, name, authority })), skipDuplicates: true });
  if (!schemes) {
    await tx.subsidyScheme.create({
      data: {
        companyId, name: 'PM Surya Ghar (residential)', description: 'Central subsidy for home rooftop systems: ₹30,000 a kW for the first 2 kW, ₹18,000 for the 3rd kW.',
        slabs: [{ uptoKw: 2, perKw: 30000 }, { uptoKw: 3, perKw: 18000 }], maxAmount: 78000,
      },
    });
  }
}
