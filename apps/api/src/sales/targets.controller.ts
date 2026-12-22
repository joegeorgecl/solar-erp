import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { fyMonths, monthKey, monthRange } from '../common/dates';
import { plain } from '../common/decimal';
import { audit, ensureIds } from '../company/helpers';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { teamUserIds } from './scope';

const VIEW = ['leads.view_all', 'leads.view_team', 'leads.view_own'];
const METRICS = ['orders', 'revenue', 'kw'];
const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class TargetKeyQuery {
  @IsIn(METRICS) metric: string;
  @IsIn(['company', 'region', 'user']) scope: string;
  @IsOptional() @IsString() refKey?: string; // region or user id
  @IsOptional() @IsString() @MaxLength(40) segment?: string;
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) fy: number;
}

class TargetSetDto extends TargetKeyQuery {
  @IsArray() @ArrayMinSize(12) @ArrayMaxSize(12) @IsNumber({ maxDecimalPlaces: 2 }, { each: true }) @Min(0, { each: true }) values: number[];
}

/** A won lead, reduced to what targets and incentives count. */
interface Win {
  month: string;
  value: number;
  kw: number;
  regionId: string | null;
  userId: string | null;
  segment: string | null;
}

async function wins(tx: Tx, tz: string, from: Date, to: Date): Promise<Win[]> {
  const leads = await tx.lead.findMany({
    where: { stage: { kind: 'WON' }, closedAt: { gte: from, lt: to } },
    select: { closedAt: true, estimatedValue: true, wonKw: true, regionId: true, assignedToId: true, segment: true },
  });
  return leads.map((l) => ({
    month: monthKey(tz, l.closedAt!), value: l.estimatedValue ?? 0, kw: l.wonKw?.toNumber() ?? 0, regionId: l.regionId, userId: l.assignedToId, segment: l.segment,
  }));
}

const measure = (metric: string, list: Win[]) =>
  metric === 'orders' ? list.length : Math.round(list.reduce((s, w) => s + (metric === 'kw' ? w.kw : w.value), 0) * 1000) / 1000;
const segMatch = (segment: string) => (w: Win) => !segment || (w.segment ?? '').toLowerCase() === segment.toLowerCase();

@RequireModule('sales')
@Controller('sales/targets')
export class TargetsController {
  constructor(private prisma: PrismaService) {}

  /** The 12 monthly targets of one line (company, a region or a person) for a financial year. */
  @Get('setup')
  @RequirePermissions('targets.manage')
  setup(@Auth() auth: AuthContext, @Query() q: TargetKeyQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const months = fyMonths(q.fy);
      const rows = await tx.salesTarget.findMany({ where: { metric: q.metric, scope: q.scope, refKey: q.refKey ?? '', segment: q.segment ?? '', month: { in: months } } });
      return { months: months.map((m) => ({ month: m, value: rows.find((r) => r.month === m)?.value.toNumber() ?? 0 })) };
    });
  }

  @Put('setup')
  @RequirePermissions('targets.manage')
  save(@Auth() auth: AuthContext, @Body() dto: TargetSetDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const refKey = dto.scope === 'company' ? '' : dto.refKey ?? '';
      if (dto.scope === 'region') await ensureIds(tx.region, [refKey], 'region');
      if (dto.scope === 'user') await ensureIds(tx.user, [refKey], 'person');
      const segment = dto.segment?.trim() ?? '';
      const months = fyMonths(dto.fy);
      const key = { metric: dto.metric, scope: dto.scope, refKey, segment };
      await tx.salesTarget.deleteMany({ where: { ...key, month: { in: months } } });
      await tx.salesTarget.createMany({
        data: months.map((month, i) => ({ companyId: auth.companyId, ...key, month, value: dto.values[i] })).filter((r) => r.value > 0),
      });
      await audit(tx, auth, 'targets.set', 'sales_target', undefined, { ...key, fy: dto.fy, total: dto.values.reduce((a, b) => a + b, 0) });
      return { ok: true };
    });
  }

  /**
   * Target against achieved for a financial year, month by month, with a breakdown by region and person.
   * People without targets.manage only see their own line.
   */
  @Get('progress')
  @RequirePermissions(...VIEW)
  progress(@Auth() auth: AuthContext, @Query() q: TargetKeyQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const all = auth.permissions.has('targets.manage');
      const scope = all ? q.scope : 'user';
      const refKey = scope === 'company' ? '' : all ? q.refKey ?? '' : auth.id;
      const segment = q.segment ?? '';
      const months = fyMonths(q.fy);
      const from = monthRange(auth.timezone, months[0]).start;
      const to = monthRange(auth.timezone, months[11]).end;
      const [won, targets, regions, users] = await Promise.all([
        wins(tx, auth.timezone, from, to),
        tx.salesTarget.findMany({ where: { metric: q.metric, segment, month: { in: months } } }),
        tx.region.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, regions: { select: { regionId: true } } }, orderBy: { name: 'asc' } }),
      ]);
      const mine = won.filter(segMatch(segment));
      const inLine = (s: string, ref: string) => (w: Win) => s === 'company' || (s === 'region' ? w.regionId === ref : w.userId === ref);
      const targetOf = (s: string, ref: string, month?: string) =>
        targets.filter((t) => t.scope === s && t.refKey === ref && (!month || t.month === month)).reduce((a, t) => a + t.value.toNumber(), 0);

      const line = mine.filter(inLine(scope, refKey));
      const monthly = months.map((m) => ({ month: m, target: targetOf(scope, refKey, m), achieved: measure(q.metric, line.filter((w) => w.month === m)) }));
      const row = (s: string, id: string, name: string) => {
        const list = mine.filter(inLine(s, id));
        return { id, name, target: targetOf(s, id), achieved: measure(q.metric, list), monthly: months.map((m) => ({ target: targetOf(s, id, m), achieved: measure(q.metric, list.filter((w) => w.month === m)) })) };
      };
      const regionRows = scope === 'company' && all ? regions.map((r) => row('region', r.id, r.name)).filter((r) => r.target || r.achieved) : [];
      const peopleIn = scope === 'region' ? users.filter((u) => u.regions.some((r) => r.regionId === refKey)) : users;
      const userRows = scope !== 'user' && all ? peopleIn.map((u) => row('user', u.id, u.name)).filter((r) => r.target || r.achieved) : [];
      return { metric: q.metric, scope, refKey, segment, fy: q.fy, months: monthly, regions: regionRows, users: userRows };
    });
  }
}

// ── Incentives ──

class SlabDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) from: number;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) to?: number | null;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100) rate: number;
}

class PolicyDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsUUID() roleId: string;
  @IsOptional() @nullable() @IsString() @MaxLength(40) segment?: string | null;
  @IsDateString() validFrom: string;
  @IsDateString() validTo: string;
  @IsIn(['ACTIVE', 'DRAFT']) status: string;
  @IsIn(['self', 'team', 'self_team']) basis: string;
  @IsIn(['marginal', 'flat']) mode: string;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SlabDto) slabs: SlabDto[];
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) perKw?: number | null;
}

class MonthQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) month?: string;
  @IsOptional() @IsUUID() roleId?: string;
}

type Slab = { from: number; to: number | null; rate: number };

/** Incentive on an amount. marginal: each slab's rate on the part that falls in it. flat: the reached slab's rate on the whole amount. */
export function slabIncentive(amount: number, slabs: Slab[], mode: string) {
  const sorted = [...slabs].sort((a, b) => a.from - b.from);
  if (mode === 'flat') {
    const s = sorted.filter((x) => amount >= x.from && (x.to == null || amount < x.to)).pop();
    return s ? Math.round((amount * s.rate) / 100) : 0;
  }
  return Math.round(sorted.reduce((sum, x) => sum + (Math.max(0, Math.min(amount, x.to ?? Infinity) - x.from) * x.rate) / 100, 0));
}

@RequireModule('sales')
@Controller('sales/incentives')
export class IncentivesController {
  constructor(private prisma: PrismaService) {}

  @Get('policies')
  @RequirePermissions('incentives.manage', 'incentives.view_all')
  policies(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const [items, roles] = await Promise.all([
        tx.incentivePolicy.findMany({ orderBy: [{ status: 'asc' }, { validFrom: 'desc' }], include: { role: { select: { id: true, name: true } } } }),
        tx.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      ]);
      return plain({ items, roles });
    });
  }

  @Post('policies')
  @RequirePermissions('incentives.manage')
  create(@Auth() auth: AuthContext, @Body() dto: PolicyDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureIds(tx.role, [dto.roleId], 'role');
      const p = await tx.incentivePolicy.create({ data: { companyId: auth.companyId, ...this.fields(dto) } });
      await audit(tx, auth, 'incentive.create', 'incentive_policy', p.id, { name: p.name });
      return plain(p);
    });
  }

  @Patch('policies/:id')
  @RequirePermissions('incentives.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PolicyDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureIds(tx.role, [dto.roleId], 'role');
      const p = await tx.incentivePolicy.update({ where: { id }, data: this.fields(dto) });
      await audit(tx, auth, 'incentive.update', 'incentive_policy', id, { name: p.name });
      return plain(p);
    });
  }

  @Delete('policies/:id')
  @RequirePermissions('incentives.manage')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.incentivePolicy.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Policy not found');
      await tx.incentivePolicy.delete({ where: { id } });
      await audit(tx, auth, 'incentive.delete', 'incentive_policy', id, { name: p.name });
      return { ok: true };
    });
  }

  /**
   * Each person's incentive for a month, from the policy of their role in force that month.
   * Without incentives.view_all a person sees only their own line.
   */
  @Get()
  @RequirePermissions(...VIEW, 'incentives.view_all')
  month(@Auth() auth: AuthContext, @Query() q: MonthQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const month = q.month ?? monthKey(auth.timezone, new Date());
      const { start, end } = monthRange(auth.timezone, month);
      const day = (d: string) => new Date(d + 'T00:00:00Z');
      const first = day(`${month}-01`);
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
      const all = auth.permissions.has('incentives.view_all');
      const [policies, users, won] = await Promise.all([
        tx.incentivePolicy.findMany({ where: { status: 'ACTIVE', validFrom: { lte: last }, validTo: { gte: first } }, orderBy: { validFrom: 'desc' } }),
        tx.user.findMany({
          where: { status: 'ACTIVE', ...(!all && { id: auth.id }), ...(q.roleId && { roles: { some: { roleId: q.roleId } } }) },
          select: { id: true, name: true, roles: { select: { role: { select: { id: true, name: true } } } }, regions: { select: { region: { select: { name: true } } } } },
          orderBy: { name: 'asc' },
        }),
        wins(tx, auth.timezone, start, end),
      ]);

      const rows = [];
      for (const u of users) {
        const roleIds = u.roles.map((r) => r.role.id);
        const policy = policies.find((p) => roleIds.includes(p.roleId));
        if (!policy) continue;
        const seg = policy.segment ?? '';
        const mineWon = won.filter((w) => w.userId === u.id).filter(segMatch(seg));
        const team = policy.basis === 'self' ? [] : (await teamUserIds(tx, u.id)).filter((id) => id !== u.id);
        const teamWon = won.filter((w) => w.userId && team.includes(w.userId)).filter(segMatch(seg));
        const selfRevenue = measure('revenue', mineWon), teamRevenue = measure('revenue', teamWon);
        const counted = policy.basis === 'self' ? mineWon : policy.basis === 'team' ? teamWon : [...mineWon, ...teamWon];
        const revenue = measure('revenue', counted), kw = measure('kw', counted);
        const fromSlabs = slabIncentive(revenue, policy.slabs as Slab[], policy.mode);
        const fromKw = Math.round(kw * (policy.perKw?.toNumber() ?? 0));
        rows.push({
          userId: u.id, name: u.name, role: u.roles.find((r) => r.role.id === policy.roleId)!.role.name, region: u.regions.map((r) => r.region.name).join(', '),
          policy: { id: policy.id, name: policy.name, basis: policy.basis },
          orders: counted.length, selfRevenue, teamRevenue, revenue, kw, fromSlabs, fromKw, incentive: fromSlabs + fromKw,
        });
      }
      const byRole: Record<string, { people: number; total: number }> = {};
      for (const r of rows) {
        byRole[r.role] ??= { people: 0, total: 0 };
        byRole[r.role].people++;
        byRole[r.role].total += r.incentive;
      }
      return { month, rows, total: rows.reduce((s, r) => s + r.incentive, 0), byRole: Object.entries(byRole).map(([role, v]) => ({ role, ...v, average: Math.round(v.total / v.people) })) };
    });
  }

  private fields(dto: PolicyDto): Omit<Prisma.IncentivePolicyUncheckedCreateInput, 'companyId'> {
    if (dto.validTo < dto.validFrom) throw new BadRequestException('"Valid to" must be on or after "valid from"');
    const slabs = [...dto.slabs].sort((a, b) => a.from - b.from).map((s) => ({ from: s.from, to: s.to ?? null, rate: s.rate }));
    slabs.forEach((s, i) => {
      if (s.to != null && s.to <= s.from) throw new BadRequestException(`Slab ${i + 1}: "to" must be more than "from"`);
      const next = slabs[i + 1];
      if (next && (s.to == null || next.from < s.to)) throw new BadRequestException(`Slabs ${i + 1} and ${i + 2} overlap`);
    });
    if (!slabs.length && !dto.perKw) throw new BadRequestException('Add at least one slab or an amount per kW');
    return {
      name: dto.name.trim(), roleId: dto.roleId, segment: dto.segment?.trim() || null,
      validFrom: new Date(dto.validFrom.slice(0, 10) + 'T00:00:00Z'), validTo: new Date(dto.validTo.slice(0, 10) + 'T00:00:00Z'),
      status: dto.status, basis: dto.basis, mode: dto.mode, slabs, perKw: dto.perKw ?? null,
    };
  }
}
