import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient, StageKind } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** Stages every company starts with. They can rename, reorder, add and remove them. */
export const DEFAULT_STAGES: { name: string; color: string; kind?: StageKind; isDefault?: boolean }[] = [
  { name: 'New', color: 'slate', isDefault: true },
  { name: 'Contacted', color: 'blue' },
  { name: 'Follow up', color: 'amber' },
  { name: 'Interested', color: 'violet' },
  { name: 'Site visit scheduled', color: 'cyan' },
  { name: 'Site visit done', color: 'cyan' },
  { name: 'Proposal sent', color: 'indigo' },
  { name: 'Negotiation', color: 'amber' },
  { name: 'Won', color: 'green', kind: 'WON' },
  { name: 'Lost', color: 'red', kind: 'LOST' },
  { name: 'Not feasible', color: 'red', kind: 'LOST' },
];

export const DEFAULT_SOURCES = ['Website', 'Referral', 'Walk-in', 'Incoming call', 'Meta ads', 'Dealer', 'Door to door', 'Other'];

/** Create default stages and sources if the company has none yet. Safe to call more than once. */
export async function ensureSalesDefaults(db: Db, companyId: string) {
  if (!(await db.leadStage.count({ where: { companyId } }))) {
    await db.leadStage.createMany({
      data: DEFAULT_STAGES.map((s, i) => ({ companyId, name: s.name, color: s.color, kind: s.kind ?? 'OPEN', isDefault: !!s.isDefault, sortOrder: i })),
    });
  }
  if (!(await db.leadSource.count({ where: { companyId } }))) {
    await db.leadSource.createMany({ data: DEFAULT_SOURCES.map((name) => ({ companyId, name })) });
  }
}


/** Keep digits and a leading +, so "98470 12345" and "9847012345" match. */
export function normalizePhone(p: string) {
  const t = p.trim();
  return (t.startsWith('+') ? '+' : '') + t.replace(/\D/g, '');
}

/**
 * A KSEB consumer number, digits only, or null when empty. Spaces and dashes are dropped.
 * Throws a plain message when it can't be one. The section code is digits 3-6.
 */
export function cleanConsumerNumber(v: string | null | undefined): { consumerNumber: string; sectionCode: string } | null {
  if (v === null || v === undefined || !String(v).trim()) return null;
  const digits = String(v).replace(/[\s-]/g, '');
  if (!/^\d{6,16}$/.test(digits)) throw new BadRequestException('The consumer number should be 6 to 16 digits (usually 13)');
  return { consumerNumber: digits, sectionCode: digits.slice(2, 6) };
}
