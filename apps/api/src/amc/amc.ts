import { AmcContract, Prisma } from '@prisma/client';
import { dayKey } from '../common/dates';
import { notify, usersWithPermission } from '../common/notify';
import { nextCode } from '../common/numbering';
import { Tx } from '../prisma/prisma.service';

/** Ticket types every company starts with; the ones marked true can be counted as visits in a package. */
export const DEFAULT_TYPES: [string, string, boolean][] = [
  ['cleaning', 'Cleaning', true],
  ['preventive_maintenance', 'Preventive maintenance', true],
  ['cleaning_pm', 'Cleaning + PM', true],
  ['corrective', 'Corrective', true],
  ['site_survey', 'Site survey', false],
  ['complaint', 'Complaint', false],
  ['other', 'Other', false],
];

export const DEFAULT_ISSUES: [string, string][] = [
  ['low_generation', 'Low generation'],
  ['inverter_fault', 'Inverter fault / error code'],
  ['no_generation', 'No generation'],
  ['panel_damage', 'Panel damage'],
  ['wiring', 'Wiring'],
  ['mcb_trip', 'MCB trip'],
  ['meter', 'Meter / net metering'],
  ['monitoring', 'Monitoring / app issue'],
  ['cleaning', 'Cleaning'],
  ['other', 'Other'],
];

/** Statuses of a ticket someone still has to act on. */
export const OPEN_TICKET = ['OPEN', 'SCHEDULED', 'IN_PROGRESS', 'RESCHEDULE'] as const;

const DAY = 86_400_000;
export const todayUtc = (tz: string) => new Date(dayKey(tz, new Date()) + 'T00:00:00Z');
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
export function addMonths(d: Date, months: number) {
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + months, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last)));
}
/** A term of N months starting on `start` ends the day before the same date N months later. */
export const termEnd = (start: Date, months: number) => addDays(addMonths(start, months), -1);

/** Creates the default ticket types and issue categories the first time a company opens AMC & service. */
export async function ensureServiceDefaults(tx: Tx, companyId: string) {
  if (await tx.serviceType.count()) return;
  await tx.serviceType.createMany({
    data: [
      ...DEFAULT_TYPES.map(([key, name, inPackage], i) => ({ companyId, kind: 'type', key, name, inPackage, sortOrder: i })),
      ...DEFAULT_ISSUES.map(([key, name], i) => ({ companyId, kind: 'issue', key, name, sortOrder: i })),
    ],
    skipDuplicates: true,
  });
}

export function ticketEvent(tx: Tx, companyId: string, ticketId: string, userId: string | null, text: string, isNote = false) {
  return tx.ticketEvent.create({ data: { companyId, ticketId, userId, text: text.slice(0, 1000), isNote } });
}

export type Visits = Record<string, number>;
export const visitsOf = (v: Prisma.JsonValue): Visits => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Visits) : {});
export const visitCount = (v: Prisma.JsonValue) => Object.values(visitsOf(v)).reduce((a, n) => a + (Number(n) || 0), 0);

/** Visits of each type spread evenly over the term: each one falls in the middle of its share of the term. */
export function planVisits(start: Date, end: Date, visits: Visits) {
  const days = Math.round((end.getTime() - start.getTime()) / DAY) + 1;
  const out: { typeKey: string; seq: number; of: number; dueDate: Date }[] = [];
  for (const [typeKey, n] of Object.entries(visits)) {
    for (let i = 0; i < n; i++) out.push({ typeKey, seq: i + 1, of: n, dueDate: addDays(start, Math.floor((days * (i + 0.5)) / n)) });
  }
  return out.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
}

/** Starts a contract on a date: fixes its term, lays out its visits (those already past are skipped) and raises any that are due. */
export async function activateContract(tx: Tx, companyId: string, tz: string, c: Pick<AmcContract, 'id' | 'termMonths' | 'visits'>, start: Date) {
  const end = termEnd(start, c.termMonths);
  const t0 = todayUtc(tz);
  await tx.amcContract.update({ where: { id: c.id }, data: { status: 'ACTIVE', startDate: start, endDate: end } });
  await tx.amcVisit.createMany({
    data: planVisits(start, end, visitsOf(c.visits)).map((v) => ({ companyId, contractId: c.id, ...v, skipped: v.dueDate < t0 })),
  });
  return end;
}

/** Called when a project is completed: AMCs planned on it start today. */
export async function startPlannedAmcs(tx: Tx, companyId: string, projectId: string, actorId: string | null) {
  const planned = await tx.amcContract.findMany({ where: { projectId, status: 'PLANNED' } });
  if (!planned.length) return;
  const { timezone } = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
  for (const c of planned) {
    const end = await activateContract(tx, companyId, timezone, c, todayUtc(timezone));
    await tx.projectEvent.create({ data: { companyId, projectId, userId: actorId, text: `AMC ${c.code} started (${c.packageName}, until ${end.toISOString().slice(0, 10)})` } });
  }
  await raiseDueVisits(tx, companyId, timezone);
}

/** Called when a project is cancelled: AMCs waiting for it to finish are cancelled too. */
export async function cancelPlannedAmcs(tx: Tx, projectId: string) {
  return tx.amcContract.updateMany({ where: { projectId, status: 'PLANNED' }, data: { status: 'CANCELLED', cancelReason: 'Project cancelled' } });
}

/**
 * Housekeeping that runs whenever after-sales screens are opened (there is no scheduler):
 * contracts past their end date expire, and AMC visits due within the lead window become tickets.
 * A per-company lock stops two requests from raising the same visit twice.
 */
export async function raiseDueVisits(tx: Tx, companyId: string, tz: string) {
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${'amc-visits:' + companyId}))) AS l`;
  const t0 = todayUtc(tz);
  const expired = await tx.amcContract.findMany({ where: { status: 'ACTIVE', endDate: { lt: t0 } }, select: { id: true } });
  if (expired.length) {
    const ids = expired.map((c) => c.id);
    await tx.amcContract.updateMany({ where: { id: { in: ids } }, data: { status: 'EXPIRED' } });
    await tx.amcVisit.updateMany({ where: { contractId: { in: ids }, skipped: false, ticket: { is: null } }, data: { skipped: true } });
  }

  const { visitLeadDays } = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { visitLeadDays: true } });
  const due = await tx.amcVisit.findMany({
    where: { skipped: false, ticket: { is: null }, dueDate: { lte: addDays(t0, visitLeadDays) }, contract: { status: 'ACTIVE' } },
    include: { contract: { select: { id: true, code: true, projectId: true } } },
    orderBy: { dueDate: 'asc' },
    take: 200,
  });
  if (!due.length) return 0;
  const types = await tx.serviceType.findMany({ where: { kind: 'type' }, select: { key: true, name: true } });
  const name = (k: string) => types.find((t) => t.key === k)?.name ?? k;
  for (const v of due) {
    const t = await tx.serviceTicket.create({
      data: {
        companyId, code: await nextCode(tx, companyId, 'ticket', tz), projectId: v.contract.projectId, contractId: v.contract.id, visitId: v.id,
        typeKey: v.typeKey, source: 'amc', summary: `${name(v.typeKey)} visit ${v.seq} of ${v.of}`, dueDate: v.dueDate,
      },
    });
    await ticketEvent(tx, companyId, t.id, null, `Raised from AMC ${v.contract.code}: visit due ${v.dueDate.toISOString().slice(0, 10)}`);
  }
  const assigners = await usersWithPermission(tx, 'tickets.assign');
  await notify(tx, companyId, null, assigners, {
    kind: 'amc_visits_due', title: due.length === 1 ? '1 AMC visit is due' : `${due.length} AMC visits are due`,
    body: 'Give them to a technician with a date', link: '/amc/tickets?view=unassigned',
  });
  return due.length;
}
