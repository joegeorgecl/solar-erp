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

/** Next running number for this company, e.g. nextNumber(tx, cid, 'lead') → 42. */
export async function nextNumber(db: Db, companyId: string, key: string) {
  const c = await db.counter.upsert({
    where: { companyId_key: { companyId, key } },
    create: { companyId, key, value: 1 },
    update: { value: { increment: 1 } },
  });
  return c.value;
}

/** Keep digits and a leading +, so "98470 12345" and "9847012345" match. */
export function normalizePhone(p: string) {
  const t = p.trim();
  return (t.startsWith('+') ? '+' : '') + t.replace(/\D/g, '');
}
