import { BadRequestException, Controller, ForbiddenException, Get, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { byEndOf, dayStart, monthKey, monthRange } from '../common/dates';
import { plain } from '../common/decimal';
import { PrismaService } from '../prisma/prisma.service';
import { advanceBalances, KIND_LABEL } from './money.controller';
import { isLocked, projectScope, today } from './workflow';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;
const person = { select: { id: true, name: true } } as const;
const projectRef = { select: { id: true, code: true, name: true, city: true, phone: true, address: true, siteLat: true, siteLng: true, locationLink: true, region: { select: { id: true, name: true } } } } as const;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

class PlannerQuery {
  @Matches(DATE) date: string;
  @IsOptional() @IsIn(['work', 'docs', 'all']) track?: string;
  @IsOptional() @IsUUID() regionId?: string;
}

class ReportQuery {
  @IsIn(['team', 'delayed', 'steps', 'collections', 'advances']) kind: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
}

@RequireModule('operations')
@Controller('ops')
export class OpsReportsController {
  constructor(private prisma: PrismaService) {}

  @Get('dashboard')
  @RequirePermissions('ops.reports', 'projects.manage')
  dashboard(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t0 = today(auth.timezone);
      const tomorrow = new Date(t0.getTime() + DAY);
      const month = monthRange(auth.timezone, monthKey(auth.timezone, new Date()));
      const scope = projectScope(auth);
      const active = await tx.project.findMany({
        where: { AND: [scope, { status: 'ACTIVE' }] },
        select: { id: true, code: true, name: true, steps: { select: { id: true, key: true, name: true, track: true, sort: true, status: true, dependsOn: true, dueDate: true, owner: person } } },
      });
      const [onHold, completedMonth, newMonth, payments, claims, issues, planned, recent] = await Promise.all([
        tx.project.count({ where: { AND: [scope, { status: 'ON_HOLD' }] } }),
        tx.project.count({ where: { AND: [scope, { status: 'COMPLETED', completedAt: { gte: month.start, lt: month.end } }] } }),
        tx.project.count({ where: { AND: [scope, { createdAt: { gte: month.start, lt: month.end } }] } }),
        tx.customerPayment.aggregate({ where: { status: 'PENDING', project: scope }, _count: true, _sum: { amount: true } }),
        tx.claim.count({ where: { status: 'PENDING' } }),
        tx.projectIssue.count({ where: { status: 'OPEN', project: scope } }),
        tx.projectStep.groupBy({ by: ['ownerId'], where: { plannedFor: tomorrow, status: 'PENDING', project: { AND: [scope, { status: 'ACTIVE' }] } }, _count: true }),
        tx.projectEvent.findMany({ where: { project: scope }, orderBy: { createdAt: 'desc' }, take: 12, include: { user: person, project: { select: { id: true, code: true, name: true } } } }),
      ]);

      // Where active projects are waiting, step by step, per track.
      const byStep = new Map<string, { key: string; name: string; track: string; sort: number; waiting: number; late: number }>();
      const attention: { projectId: string; code: string; project: string; step: string; owner: { id: string; name: string } | null; daysLate: number }[] = [];
      let delayed = 0;
      for (const p of active) {
        let late = false;
        for (const s of p.steps) {
          if (s.status !== 'PENDING' || isLocked(s, p.steps)) continue;
          const row = byStep.get(s.key) ?? { key: s.key, name: s.name, track: s.track, sort: s.sort, waiting: 0, late: 0 };
          row.waiting++;
          if (s.dueDate && s.dueDate < t0) {
            row.late++;
            late = true;
            attention.push({ projectId: p.id, code: p.code, project: p.name, step: s.name, owner: s.owner, daysLate: Math.round((t0.getTime() - s.dueDate.getTime()) / DAY) });
          }
          byStep.set(s.key, row);
        }
        if (late || p.steps.some((s) => s.status === 'PENDING' && s.dueDate && s.dueDate < t0)) delayed++;
      }
      const names = await tx.user.findMany({ where: { id: { in: planned.map((x) => x.ownerId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
      return plain({
        kpis: { active: active.length, onHold, delayed, completedMonth, newMonth, openIssues: issues, claimsPending: claims, paymentsPending: { count: payments._count, amount: payments._sum.amount ?? 0 } },
        byStep: [...byStep.values()].sort((a, b) => a.sort - b.sort),
        attention: attention.sort((a, b) => b.daysLate - a.daysLate).slice(0, 15),
        tomorrow: planned.map((x) => ({ user: names.find((n) => n.id === x.ownerId) ?? { id: '', name: 'Not given to anyone' }, jobs: x._count })).sort((a, b) => b.jobs - a.jobs),
        recent,
      });
    });
  }

  /** The coordinator's board for one day: what is planned, what is ready to plan, and how loaded each person is. */
  @Get('planner')
  @RequirePermissions('projects.manage')
  planner(@Auth() auth: AuthContext, @Query() q: PlannerQuery) {
    if (!auth.modules.includes('coordinator')) throw new ForbiddenException('The planner is part of the Coordinator module, which your plan does not include');
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const date = new Date(q.date + 'T00:00:00Z');
      if (Number.isNaN(date.getTime())) throw new BadRequestException('Bad date');
      const t0 = today(auth.timezone);
      const projectWhere: Prisma.ProjectWhereInput = { status: 'ACTIVE', ...(q.regionId && { regionId: q.regionId }) };
      const track = q.track && q.track !== 'all' ? { track: q.track } : {};
      const steps = await tx.projectStep.findMany({
        where: { status: 'PENDING', project: projectWhere, ...track, OR: [{ plannedFor: date }, { plannedFor: null }, { plannedFor: { lt: date } }] },
        include: { owner: person, project: { select: { ...projectRef.select, steps: { select: { key: true, status: true, name: true } } } } },
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }],
      });
      const shaped = steps.map(({ project: { steps: all, ...project }, ...s }) => ({
        ...s, project, locked: isLocked(s, all), late: !!s.dueDate && s.dueDate < t0,
        missed: !!s.plannedFor && s.plannedFor < date, // was planned for an earlier day and is still not done
      }));
      const planned = shaped.filter((s) => s.plannedFor && s.plannedFor.getTime() === date.getTime());
      const ready = shaped.filter((s) => !s.locked && !(s.plannedFor && s.plannedFor.getTime() === date.getTime()));
      const [users, attendance] = await Promise.all([
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, roles: { select: { role: { select: { name: true } } } }, regions: { select: { region: { select: { name: true } } } } }, orderBy: { name: 'asc' } }),
        date.getTime() === t0.getTime() ? tx.attendanceDay.findMany({ where: { date }, select: { userId: true, outAt: true } }) : Promise.resolve([]),
      ]);
      return plain({
        date: q.date,
        planned, ready: ready.slice(0, 200), readyTotal: ready.length,
        people: users.map((u) => ({
          id: u.id, name: u.name, roles: u.roles.map((r) => r.role.name), regions: u.regions.map((r) => r.region.name),
          jobs: planned.filter((s) => s.ownerId === u.id).length,
          dayStatus: date.getTime() !== t0.getTime() ? null : (() => { const a = attendance.find((x) => x.userId === u.id); return !a ? 'not_started' : a.outAt ? 'ended' : 'working'; })(),
        })),
      });
    });
  }

  @Get('reports')
  @RequirePermissions('ops.reports')
  reports(@Auth() auth: AuthContext, @Query() q: ReportQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t0 = today(auth.timezone);
      const from = q.from ? new Date(q.from + 'T00:00:00Z') : new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth(), 1));
      const to = q.to ? new Date(new Date(q.to + 'T00:00:00Z').getTime() + DAY) : new Date(t0.getTime() + DAY);
      // from/to are calendar dates (for date columns); range is the same period as instants (for timestamps)
      const range = { gte: dayStart(auth.timezone, from), lt: dayStart(auth.timezone, to) };
      const scope = projectScope(auth);

      if (q.kind === 'team') {
        const [steps, managed] = await Promise.all([
          tx.projectStep.findMany({ where: { ownerId: { not: null }, project: scope }, select: { ownerId: true, status: true, dueDate: true, doneAt: true, project: { select: { status: true } } } }),
          tx.project.groupBy({ by: ['managerId', 'status'], where: { AND: [scope, { managerId: { not: null } }] }, _count: true }),
        ]);
        const users = await tx.user.findMany({ select: { id: true, name: true, status: true, roles: { select: { role: { select: { name: true } } } } } });
        const rows = users.map((u) => {
          const mine = steps.filter((s) => s.ownerId === u.id);
          const open = mine.filter((s) => s.status === 'PENDING' && s.project.status === 'ACTIVE');
          const done = mine.filter((s) => s.status === 'DONE' && s.doneAt && s.doneAt >= range.gte && s.doneAt < range.lt);
          const onTime = done.filter((s) => !s.dueDate || byEndOf(auth.timezone, s.doneAt!, s.dueDate));
          const m = (st: string) => managed.find((x) => x.managerId === u.id && x.status === st)?._count ?? 0;
          return {
            id: u.id, name: u.name, inactive: u.status !== 'ACTIVE', roles: u.roles.map((r) => r.role.name).join(', '),
            openSteps: open.length, overdue: open.filter((s) => s.dueDate && s.dueDate < t0).length,
            doneInPeriod: done.length, onTimePct: pct(onTime.length, done.length),
            managingActive: m('ACTIVE') + m('ON_HOLD'), managedCompleted: m('COMPLETED'),
          };
        }).filter((r) => r.openSteps || r.doneInPeriod || r.managingActive || r.managedCompleted);
        return { kind: q.kind, rows: rows.sort((a, b) => b.doneInPeriod - a.doneInPeriod || b.openSteps - a.openSteps) };
      }

      if (q.kind === 'delayed') {
        const projects = await tx.project.findMany({
          where: { AND: [scope, { status: 'ACTIVE' }] },
          include: { manager: person, steps: { select: { key: true, name: true, status: true, dependsOn: true, dueDate: true, owner: person } } },
        });
        const rows = projects.map((p) => {
          const late = p.steps.filter((s) => s.status === 'PENDING' && s.dueDate && s.dueDate < t0);
          const worst = Math.max(0, ...late.map((s) => Math.round((t0.getTime() - s.dueDate!.getTime()) / DAY)));
          const open = p.steps.filter((s) => s.status === 'PENDING' && !isLocked(s, p.steps));
          return {
            id: p.id, code: p.code, name: p.name, city: p.city, manager: p.manager, startDate: p.startDate, targetDate: p.targetDate,
            lateSteps: late.length, daysLate: worst, waitingAt: open.map((s) => ({ name: s.name, owner: s.owner, late: !!s.dueDate && s.dueDate < t0 })),
            pastTarget: !!p.targetDate && p.targetDate < t0,
          };
        }).filter((r) => r.lateSteps || r.pastTarget);
        return plain({ kind: q.kind, rows: rows.sort((a, b) => b.daysLate - a.daysLate) });
      }

      if (q.kind === 'steps') {
        // How long each step really takes from the project start, against the plan, for steps finished in the period.
        const steps = await tx.projectStep.findMany({
          where: { status: 'DONE', doneAt: range, project: scope },
          select: { key: true, name: true, track: true, sort: true, dueDate: true, doneAt: true, project: { select: { startDate: true } } },
        });
        const map = new Map<string, { key: string; name: string; track: string; sort: number; count: number; actual: number; planned: number; onTime: number }>();
        for (const s of steps) {
          const r = map.get(s.key) ?? { key: s.key, name: s.name, track: s.track, sort: s.sort, count: 0, actual: 0, planned: 0, onTime: 0 };
          const start = s.project.startDate.getTime();
          r.count++;
          r.actual += Math.max(0, (s.doneAt!.getTime() - start) / DAY);
          r.planned += s.dueDate ? (s.dueDate.getTime() - start) / DAY : 0;
          if (!s.dueDate || byEndOf(auth.timezone, s.doneAt!, s.dueDate)) r.onTime++;
          map.set(s.key, r);
        }
        const rows = [...map.values()].sort((a, b) => a.sort - b.sort).map((r) => ({
          key: r.key, name: r.name, track: r.track, count: r.count,
          avgDays: Math.round((r.actual / r.count) * 10) / 10, plannedDays: Math.round((r.planned / r.count) * 10) / 10, onTimePct: pct(r.onTime, r.count),
        }));
        return { kind: q.kind, rows };
      }

      if (q.kind === 'collections') {
        const [projects, paid, inPeriod] = await Promise.all([
          tx.project.findMany({ where: { AND: [scope, { status: { in: ['ACTIVE', 'ON_HOLD', 'COMPLETED'] } }] }, select: { id: true, code: true, name: true, status: true, value: true, manager: person } }),
          tx.customerPayment.groupBy({ by: ['projectId', 'refund', 'status'], where: { status: { in: ['CONFIRMED', 'PENDING'] }, project: scope }, _sum: { amount: true } }),
          tx.customerPayment.findMany({ where: { status: 'CONFIRMED', receivedOn: { gte: from, lt: to }, project: scope }, select: { amount: true, refund: true, mode: true } }),
        ]);
        const sum = (id: string, status: string) => paid.filter((x) => x.projectId === id && x.status === status).reduce((a, x) => a + (x.refund ? -1 : 1) * (x._sum.amount?.toNumber() ?? 0), 0);
        const rows = projects.map((p) => {
          const value = p.value.toNumber();
          const got = sum(p.id, 'CONFIRMED');
          return { id: p.id, code: p.code, name: p.name, status: p.status, manager: p.manager, value, paid: got, waiting: sum(p.id, 'PENDING'), balance: Math.round((value - got) * 100) / 100, paidPct: pct(got, value) };
        }).sort((a, b) => b.balance - a.balance);
        const byMode: Record<string, number> = {};
        for (const x of inPeriod) byMode[x.mode] = (byMode[x.mode] ?? 0) + (x.refund ? -1 : 1) * x.amount.toNumber();
        return plain({
          kind: q.kind, rows,
          totals: {
            value: rows.reduce((a, r) => a + r.value, 0), paid: rows.reduce((a, r) => a + r.paid, 0), balance: rows.reduce((a, r) => a + r.balance, 0), waiting: rows.reduce((a, r) => a + r.waiting, 0),
            collectedInPeriod: Object.values(byMode).reduce((a, n) => a + n, 0), byMode,
          },
        });
      }

      // advances: what each person holds, and claims by kind in the period
      const [balances, claims, users] = await Promise.all([
        advanceBalances(tx),
        tx.claim.groupBy({ by: ['kind', 'status'], where: { spentOn: { gte: from, lt: to } }, _sum: { amount: true }, _count: true }),
        tx.user.findMany({ select: { id: true, name: true } }),
      ]);
      const rows = [...balances].map(([id, b]) => ({ id, name: users.find((u) => u.id === id)?.name ?? '?', ...b })).filter((r) => r.advances || r.expenses).sort((a, b) => b.balance - a.balance);
      return plain({
        kind: q.kind, rows,
        byKind: (Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => ({
          kind: k, label: KIND_LABEL[k],
          ...Object.fromEntries(['PENDING', 'APPROVED', 'REJECTED', 'PAID'].map((st) => [st.toLowerCase(), claims.find((c) => c.kind === k && c.status === st)?._sum.amount?.toNumber() ?? 0])),
        })),
      });
    });
  }
}
