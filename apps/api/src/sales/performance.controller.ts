import { Controller, Get, Query } from '@nestjs/common';
import { IsDateString, IsIn, IsOptional } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { dayKey, startOfDay, todayRange } from '../common/dates';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { leadScope, teamUserIds } from './scope';

const VIEW = ['leads.view_all', 'leads.view_team', 'leads.view_own'];

class BoardQuery {
  @IsOptional() @IsIn(['telecalling', 'sales']) kind?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

/** Share of b that became a; null when there is nothing to divide by. Capped at 100, since orders or visits can come from leads worked before the period. */
const pct = (a: number, b: number) => (b ? Math.min(100, Math.round((a / b) * 1000) / 10) : null);

/** People whose numbers this caller may see on the monitoring page. */
async function visibleUsers(tx: Tx, auth: AuthContext) {
  if (auth.permissions.has('leads.view_all')) return null; // everyone
  if (auth.permissions.has('leads.view_team')) return teamUserIds(tx, auth.id);
  return [auth.id];
}

@RequireModule('sales')
@Controller('sales/performance')
export class PerformanceController {
  constructor(private prisma: PrismaService) {}

  /**
   * Rankings. Company-wide, so everyone sees where they stand.
   * Telecalling: calls, connected calls, visits fixed ("qualified"). Sales: visits done, quotes sent, orders won, revenue, kW.
   */
  @Get('leaderboard')
  @RequirePermissions(...VIEW)
  leaderboard(@Auth() auth: AuthContext, @Query() q: BoardQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const tz = auth.timezone;
      const [y, m] = dayKey(tz, new Date()).split('-').map(Number);
      const from = q.from ? new Date(q.from) : startOfDay(tz, new Date(Date.UTC(y, m - 1, 1, 12)));
      const to = q.to ? new Date(q.to) : todayRange(tz).end;
      const range = { gte: from, lt: to };
      const users = await tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, roles: { select: { role: { select: { name: true } } } } } });
      const who = (id: string) => users.find((u) => u.id === id);
      const count = (rows: { _count: number; [k: string]: any }[], key: string, id: string) => rows.find((r) => r[key] === id)?._count ?? 0;

      if ((q.kind ?? 'telecalling') === 'telecalling') {
        const [calls, connected, fixed] = await Promise.all([
          tx.leadActivity.groupBy({ by: ['userId'], where: { type: 'CALL', createdAt: range }, _count: true }),
          tx.leadActivity.groupBy({ by: ['userId'], where: { type: 'CALL', outcome: 'Connected', createdAt: range }, _count: true }),
          tx.visit.groupBy({ by: ['createdById'], where: { createdAt: range }, _count: true }),
        ]);
        const ids = new Set([...calls.map((c) => c.userId), ...fixed.map((f) => f.createdById)].filter((x): x is string => !!x && !!who(x)));
        const rows = [...ids].map((id) => {
          const c = count(calls, 'userId', id), k = count(connected, 'userId', id), v = count(fixed, 'createdById', id);
          return { userId: id, name: who(id)!.name, role: who(id)!.roles.map((r) => r.role.name).join(', '), calls: c, connected: k, qualified: v, conversion: pct(v, k) };
        });
        rows.sort((a, b) => b.qualified - a.qualified || b.connected - a.connected || b.calls - a.calls);
        return { kind: 'telecalling', from, to, rows: rows.map((r, i) => ({ rank: i + 1, ...r })) };
      }

      const [visits, quotes, won] = await Promise.all([
        tx.visit.groupBy({ by: ['assignedToId'], where: { status: 'COMPLETED', checkOutAt: range }, _count: true }),
        tx.quote.groupBy({ by: ['createdById'], where: { sentAt: range }, _count: true }),
        tx.lead.groupBy({ by: ['assignedToId'], where: { stage: { kind: 'WON' }, closedAt: range }, _count: true, _sum: { estimatedValue: true, wonKw: true } }),
      ]);
      const ids = new Set([...visits.map((v) => v.assignedToId), ...quotes.map((x) => x.createdById), ...won.map((w) => w.assignedToId)].filter((x): x is string => !!x && !!who(x)));
      const rows = [...ids].map((id) => {
        const w = won.find((x) => x.assignedToId === id);
        const v = count(visits, 'assignedToId', id);
        const orders = w?._count ?? 0;
        return {
          userId: id, name: who(id)!.name, role: who(id)!.roles.map((r) => r.role.name).join(', '),
          visits: v, quotes: count(quotes, 'createdById', id), orders, revenue: w?._sum.estimatedValue ?? 0, kw: w?._sum.wonKw?.toNumber() ?? 0, conversion: pct(orders, v),
        };
      });
      rows.sort((a, b) => b.revenue - a.revenue || b.orders - a.orders || b.visits - a.visits);
      return { kind: 'sales', from, to, rows: rows.map((r, i) => ({ rank: i + 1, ...r })) };
    });
  }

  /** Today's calling floor: what is waiting, what was done, by whom. Limited to the leads the caller may see. */
  @Get('monitoring')
  @RequirePermissions(...VIEW)
  monitoring(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const tz = auth.timezone;
      const { start, end } = todayRange(tz);
      const scope = await leadScope(tx, auth);
      const today = { gte: start, lt: end };
      const open = { stage: { kind: 'OPEN' as const } };
      const userIds = await visibleUsers(tx, auth);

      const [pending, overdue, callsToday, newLeads, recent, assignedOpen, dueByUser, visitsByUser, users] = await Promise.all([
        tx.lead.count({ where: { AND: [scope, open, { nextFollowUpAt: { lt: end } }] } }),
        tx.lead.count({ where: { AND: [scope, open, { nextFollowUpAt: { lt: start } }] } }),
        tx.leadActivity.findMany({ where: { type: 'CALL', createdAt: today, lead: scope }, select: { userId: true, outcome: true, createdAt: true } }),
        tx.lead.findMany({
          where: { AND: [scope, { createdAt: today }] }, orderBy: { createdAt: 'desc' }, take: 20,
          select: {
            id: true, code: true, name: true, phone: true, createdAt: true, intent: true,
            source: { select: { name: true } }, assignedTo: { select: { name: true } }, stage: { select: { name: true, color: true } },
            _count: { select: { activities: { where: { type: 'CALL' } } } },
          },
        }),
        tx.leadActivity.findMany({
          where: { type: 'CALL', lead: scope }, orderBy: { createdAt: 'desc' }, take: 20,
          select: {
            id: true, outcome: true, remark: true, createdAt: true, user: { select: { name: true } },
            lead: { select: { id: true, code: true, name: true, nextFollowUpAt: true, intent: true } },
          },
        }),
        tx.lead.groupBy({ by: ['assignedToId'], where: { AND: [scope, open] }, _count: true }),
        tx.lead.groupBy({ by: ['assignedToId'], where: { AND: [scope, open, { nextFollowUpAt: { lt: end } }] }, _count: true }),
        tx.visit.groupBy({ by: ['createdById'], where: { createdAt: today, lead: scope }, _count: true }),
        // Inactive people stay in: leads still sitting with them, or calls they made today, should be visible.
        tx.user.findMany({ where: userIds ? { id: { in: userIds } } : {}, select: { id: true, name: true, status: true }, orderBy: { name: 'asc' } }),
      ]);

      const hours = Array.from({ length: 24 }, () => 0);
      for (const c of callsToday) hours[Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(c.createdAt))]++;
      const connected = callsToday.filter((c) => c.outcome === 'Connected').length;
      const qualified = visitsByUser.reduce((s, v) => s + v._count, 0);

      const people = users
        .map((u) => {
          const mine = callsToday.filter((c) => c.userId === u.id);
          return {
            userId: u.id, name: u.name, inactive: u.status !== 'ACTIVE',
            openLeads: assignedOpen.find((a) => a.assignedToId === u.id)?._count ?? 0,
            due: dueByUser.find((a) => a.assignedToId === u.id)?._count ?? 0,
            calls: mine.length,
            connected: mine.filter((c) => c.outcome === 'Connected').length,
            qualified: visitsByUser.find((v) => v.createdById === u.id)?._count ?? 0,
            lastCallAt: mine.reduce<Date | null>((a, c) => (!a || c.createdAt > a ? c.createdAt : a), null),
          };
        })
        .filter((p) => p.openLeads || p.calls || p.qualified || p.due);

      return {
        kpis: { pending, overdue, calls: callsToday.length, connected, qualified, newLeads: newLeads.length },
        hours,
        people,
        newLeads: newLeads.map(({ _count, ...l }) => ({ ...l, attempts: _count.activities })),
        recent,
      };
    });
  }
}
