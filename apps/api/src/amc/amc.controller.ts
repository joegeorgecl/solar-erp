import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AmcStatus, Prisma } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { activateContract, addDays, ensureServiceDefaults, OPEN_TICKET, raiseDueVisits, todayUtc, visitCount, visitsOf, Visits } from './amc';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (s: string) => new Date(s + 'T00:00:00Z');
const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

class PackageDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsInt() @Min(1) @Max(120) termMonths: number;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) price?: number | null;
  @IsObject() visits: Record<string, number>;
  @IsOptional() @nullable() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

class TypeDto {
  @IsIn(['type', 'issue']) kind: 'type' | 'issue';
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsOptional() @IsBoolean() inPackage?: boolean;
}

class TypeEditDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @IsOptional() @IsBoolean() inPackage?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

class RulesDto {
  @IsOptional() @IsInt() @Min(15) @Max(60) repeatComplaintDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(30) visitLeadDays?: number;
}

class ContractDto {
  @IsUUID() projectId: string;
  @IsUUID() packageId: string;
  @IsOptional() @nullable() @Matches(DATE) startDate?: string | null; // completed sites only; default today
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
}

class RenewDto {
  @IsUUID() packageId: string;
  @IsOptional() @nullable() @Matches(DATE) startDate?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
}

class ReasonDto {
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

class ListQuery {
  @IsOptional() @IsString() tab?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}

/** AMC & service: packages and service rules, AMC contracts, and the completed sites they cover. */
@RequireModule('amc')
@Controller('amc')
export class AmcController {
  constructor(private prisma: PrismaService) {}

  /** Names and people every after-sales screen needs (also used by technicians working their own tickets). */
  @Get('meta')
  meta(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureServiceDefaults(tx, auth.companyId);
      const [types, packages, users, company] = await Promise.all([
        tx.serviceType.findMany({ orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.amcPackage.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { repeatComplaintDays: true, visitLeadDays: true } }),
      ]);
      const p = auth.permissions;
      return plain({
        types: types.filter((t) => t.kind === 'type'), issues: types.filter((t) => t.kind === 'issue'), packages, users, rules: company,
        can: { view: p.has('amc.view'), manage: p.has('amc.manage'), raise: p.has('tickets.raise'), assign: p.has('tickets.assign') },
      });
    });
  }

  // ───── Settings ─────

  @Get('settings')
  @RequirePermissions('amc.manage')
  settings(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureServiceDefaults(tx, auth.companyId);
      const [packages, types, rules, used] = await Promise.all([
        tx.amcPackage.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], include: { _count: { select: { contracts: true } } } }),
        tx.serviceType.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { repeatComplaintDays: true, visitLeadDays: true } }),
        tx.serviceTicket.groupBy({ by: ['typeKey'], _count: true }),
      ]);
      return plain({
        packages, rules,
        types: types.filter((t) => t.kind === 'type').map((t) => ({ ...t, tickets: used.find((u) => u.typeKey === t.key)?._count ?? 0 })),
        issues: types.filter((t) => t.kind === 'issue'),
      });
    });
  }

  private async checkVisits(tx: Tx, visits: Record<string, number>): Promise<Visits> {
    const types = await tx.serviceType.findMany({ where: { kind: 'type', active: true, inPackage: true }, select: { key: true, name: true } });
    const out: Visits = {};
    for (const [k, n] of Object.entries(visits ?? {})) {
      if (!Number.isInteger(n) || n < 0 || n > 52) throw new BadRequestException('Visits must be whole numbers from 0 to 52');
      if (!n) continue;
      if (!types.some((t) => t.key === k)) throw new BadRequestException(`"${k}" is not a ticket type that can be in a package`);
      out[k] = n;
    }
    if (!Object.keys(out).length) throw new BadRequestException('A package needs at least one visit');
    return out;
  }

  @Post('packages')
  @RequirePermissions('amc.manage')
  createPackage(@Auth() auth: AuthContext, @Body() dto: PackageDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const visits = await this.checkVisits(tx, dto.visits);
      if (await tx.amcPackage.findFirst({ where: { name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A package with this name exists');
      return plain(await tx.amcPackage.create({
        data: { companyId: auth.companyId, name: dto.name.trim(), termMonths: dto.termMonths, price: dto.price ?? null, visits, description: dto.description?.trim() || null, active: dto.active ?? true },
      }));
    });
  }

  /** Editing a package never changes contracts already sold: they keep a copy. */
  @Patch('packages/:id')
  @RequirePermissions('amc.manage')
  updatePackage(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PackageDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.amcPackage.findUnique({ where: { id } }))) throw new NotFoundException('Package not found');
      const visits = await this.checkVisits(tx, dto.visits);
      if (await tx.amcPackage.findFirst({ where: { id: { not: id }, name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A package with this name exists');
      return plain(await tx.amcPackage.update({
        where: { id },
        data: { name: dto.name.trim(), termMonths: dto.termMonths, price: dto.price ?? null, visits, description: dto.description?.trim() || null, ...(dto.active !== undefined && { active: dto.active }) },
      }));
    });
  }

  @Post('types')
  @RequirePermissions('amc.manage')
  createType(@Auth() auth: AuthContext, @Body() dto: TypeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureServiceDefaults(tx, auth.companyId);
      const name = dto.name.trim();
      const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'type';
      const all = await tx.serviceType.findMany({ where: { kind: dto.kind }, select: { key: true, name: true, sortOrder: true } });
      if (all.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new BadRequestException('This name is already in the list');
      let key = base;
      for (let i = 2; all.some((t) => t.key === key); i++) key = `${base}_${i}`;
      return tx.serviceType.create({
        data: { companyId: auth.companyId, kind: dto.kind, key, name, inPackage: dto.kind === 'type' && !!dto.inPackage, sortOrder: Math.max(0, ...all.map((t) => t.sortOrder)) + 1 },
      });
    });
  }

  @Patch('types/:id')
  @RequirePermissions('amc.manage')
  updateType(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TypeEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.serviceType.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Not found');
      if (t.kind === 'type' && t.key === 'complaint' && dto.active === false) throw new BadRequestException('Complaints use this type; it cannot be switched off');
      if (dto.name && (await tx.serviceType.findFirst({ where: { kind: t.kind, id: { not: id }, name: { equals: dto.name.trim(), mode: 'insensitive' } } }))) {
        throw new BadRequestException('This name is already in the list');
      }
      return tx.serviceType.update({
        where: { id },
        data: { ...(dto.name && { name: dto.name.trim() }), ...(dto.active !== undefined && { active: dto.active }), ...(t.kind === 'type' && dto.inPackage !== undefined && { inPackage: dto.inPackage }) },
      });
    });
  }

  @Patch('rules')
  @RequirePermissions('amc.manage')
  async rules(@Auth() auth: AuthContext, @Body() dto: RulesDto) {
    // Company settings live on the companies table, which the tenant role may read but not change.
    return this.prisma.admin.company.update({
      where: { id: auth.companyId },
      data: { ...(dto.repeatComplaintDays !== undefined && { repeatComplaintDays: dto.repeatComplaintDays }), ...(dto.visitLeadDays !== undefined && { visitLeadDays: dto.visitLeadDays }) },
      select: { repeatComplaintDays: true, visitLeadDays: true },
    });
  }

  // ───── Contracts ─────

  @Get('contracts')
  @RequirePermissions('amc.view')
  contracts(@Auth() auth: AuthContext, @Query() f: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      const t0 = todayUtc(auth.timezone), soon = addDays(t0, 30), ago = addDays(t0, -30);
      const renewedIds = (await tx.amcContract.findMany({ where: { renewedFromId: { not: null }, status: { not: 'CANCELLED' } }, select: { renewedFromId: true } })).map((c) => c.renewedFromId!);
      const expiring: Prisma.AmcContractWhereInput = { status: 'ACTIVE', endDate: { lte: soon }, id: { notIn: renewedIds } };
      const tabs: Record<string, Prisma.AmcContractWhereInput> = {
        active: { status: 'ACTIVE' }, expiring, planned: { status: 'PLANNED' }, expired: { status: 'EXPIRED' }, cancelled: { status: 'CANCELLED' }, all: {},
      };
      const q = f.q?.trim();
      const where: Prisma.AmcContractWhereInput = {
        ...(tabs[f.tab ?? 'active'] ?? tabs.active),
        ...(q && { OR: [{ code: { contains: q, mode: 'insensitive' } }, { packageName: { contains: q, mode: 'insensitive' } }, { project: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] } }] }),
      };
      const [items, active, expSoon, planned, expiredRecent] = await Promise.all([
        tx.amcContract.findMany({
          where, orderBy: [{ endDate: 'asc' }, { createdAt: 'desc' }], take: 300,
          include: { project: { select: { id: true, code: true, name: true, city: true, phone: true } }, schedule: { select: { skipped: true, ticket: { select: { status: true } } } } },
        }),
        tx.amcContract.count({ where: tabs.active }),
        tx.amcContract.count({ where: expiring }),
        tx.amcContract.count({ where: tabs.planned }),
        tx.amcContract.count({ where: { status: 'EXPIRED', endDate: { gte: ago } } }),
      ]);
      return plain({
        items: items.map(({ schedule, ...c }) => ({
          ...c, renewed: renewedIds.includes(c.id), upcoming: !!c.startDate && c.startDate > t0,
          visitsTotal: schedule.length || visitCount(c.visits), visitsDone: schedule.filter((v) => v.ticket?.status === 'CLOSED').length,
        })),
        counts: { active, expiring: expSoon, planned, expiredRecent },
      });
    });
  }

  @Get('contracts/:id')
  @RequirePermissions('amc.view')
  contract(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      const c = await tx.amcContract.findUnique({
        where: { id },
        include: {
          project: { select: { id: true, code: true, name: true, phone: true, address: true, city: true, status: true, completedAt: true } },
          createdBy: { select: { name: true } },
          schedule: { orderBy: [{ dueDate: 'asc' }, { typeKey: 'asc' }], include: { ticket: { select: { id: true, code: true, status: true, closedAt: true, assignedTo: { select: { name: true } } } } } },
        },
      });
      if (!c) throw new NotFoundException('Contract not found');
      const [renewedFrom, renewals, other] = await Promise.all([
        c.renewedFromId ? tx.amcContract.findUnique({ where: { id: c.renewedFromId }, select: { id: true, code: true } }) : null,
        tx.amcContract.findMany({ where: { renewedFromId: id }, select: { id: true, code: true, status: true } }),
        tx.serviceTicket.findMany({ where: { contractId: id, visitId: null }, orderBy: { createdAt: 'desc' }, select: { id: true, code: true, summary: true, status: true, isComplaint: true, createdAt: true } }),
      ]);
      const live = renewals.some((r) => r.status !== 'CANCELLED');
      const m = auth.permissions.has('amc.manage');
      return plain({
        ...c, renewedFrom, renewals, otherTickets: other,
        can: {
          renew: m && (c.status === 'ACTIVE' || c.status === 'EXPIRED') && !live && c.project.status !== 'CANCELLED',
          cancel: m && (c.status === 'ACTIVE' || c.status === 'PLANNED'),
        },
      });
    });
  }

  /** Nobody may hold two AMCs for the same site at once. */
  private async overlap(tx: Tx, projectId: string, start: Date | null, exceptId?: string) {
    const live = await tx.amcContract.findMany({ where: { projectId, status: { in: ['ACTIVE', 'PLANNED'] }, ...(exceptId && { id: { not: exceptId } }) } });
    for (const c of live) {
      if (c.status === 'PLANNED') throw new BadRequestException(`AMC ${c.code} is already planned for this site`);
      if (!start || (c.endDate && c.endDate >= start)) throw new BadRequestException(`This site has AMC ${c.code} until ${iso(c.endDate)}; renew it instead`);
    }
  }

  private async newContract(tx: Tx, auth: AuthContext, projectId: string, packageId: string, notes: string | null | undefined, renewedFromId: string | null) {
    const pkg = await tx.amcPackage.findUnique({ where: { id: packageId } });
    if (!pkg || !pkg.active) throw new BadRequestException('Choose an active package');
    return tx.amcContract.create({
      data: {
        companyId: auth.companyId, code: await nextCode(tx, auth.companyId, 'amc', auth.timezone), projectId, packageId: pkg.id, packageName: pkg.name,
        termMonths: pkg.termMonths, price: pkg.price, visits: visitsOf(pkg.visits), status: 'PLANNED', notes: notes?.trim() || null, renewedFromId, createdById: auth.id,
      },
    });
  }

  /** A completed site gets an AMC from its start date; a running project gets one that starts when it is completed. */
  @Post('contracts')
  @RequirePermissions('amc.manage')
  addContract(@Auth() auth: AuthContext, @Body() dto: ContractDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.project.findUnique({ where: { id: dto.projectId }, select: { id: true, status: true } });
      if (!p) throw new NotFoundException('Project not found');
      if (p.status === 'CANCELLED') throw new BadRequestException('This project was cancelled');
      const t0 = todayUtc(auth.timezone);
      const start = p.status === 'COMPLETED' ? (dto.startDate ? day(dto.startDate) : t0) : null;
      if (start && start < addDays(t0, -366)) throw new BadRequestException('The start date is more than a year ago');
      await this.overlap(tx, p.id, start);
      const c = await this.newContract(tx, auth, p.id, dto.packageId, dto.notes, null);
      const text = start ? `AMC ${c.code} added (${c.packageName})` : `AMC ${c.code} planned (${c.packageName}); it starts when the project is completed`;
      await tx.projectEvent.create({ data: { companyId: auth.companyId, projectId: p.id, userId: auth.id, text } });
      if (start) {
        await activateContract(tx, auth.companyId, auth.timezone, c, start);
        await raiseDueVisits(tx, auth.companyId, auth.timezone);
      }
      return { id: c.id, code: c.code };
    });
  }

  @Post('contracts/:id/renew')
  @RequirePermissions('amc.manage')
  renew(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenewDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const old = await tx.amcContract.findUnique({ where: { id }, include: { project: { select: { status: true } } } });
      if (!old) throw new NotFoundException('Contract not found');
      if (old.status !== 'ACTIVE' && old.status !== 'EXPIRED') throw new BadRequestException('Only an active or expired AMC can be renewed');
      if (old.project.status === 'CANCELLED') throw new BadRequestException('This project was cancelled');
      if (await tx.amcContract.findFirst({ where: { renewedFromId: id, status: { not: 'CANCELLED' } } })) throw new BadRequestException('This AMC was already renewed');
      const t0 = todayUtc(auth.timezone);
      // Renewing before the end continues the day after; renewing a lapsed AMC starts today.
      const start = dto.startDate ? day(dto.startDate) : old.status === 'ACTIVE' ? addDays(old.endDate!, 1) : t0;
      await this.overlap(tx, old.projectId, start, id);
      if (old.status === 'ACTIVE' && start <= old.endDate!) throw new BadRequestException(`The renewal must start after ${iso(old.endDate)}`);
      const c = await this.newContract(tx, auth, old.projectId, dto.packageId, dto.notes, id);
      const end = await activateContract(tx, auth.companyId, auth.timezone, c, start);
      await tx.projectEvent.create({ data: { companyId: auth.companyId, projectId: old.projectId, userId: auth.id, text: `AMC ${old.code} renewed as ${c.code} (${iso(start)} to ${iso(end)})` } });
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      return { id: c.id, code: c.code };
    });
  }

  /** Cancelling stops future visits; tickets not yet started are cancelled, work in progress is left alone. */
  @Post('contracts/:id/cancel')
  @RequirePermissions('amc.manage')
  cancel(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await tx.amcContract.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Contract not found');
      if (c.status !== 'ACTIVE' && c.status !== 'PLANNED') throw new BadRequestException('Only an active or planned AMC can be cancelled');
      await tx.amcContract.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: dto.reason.trim() } });
      await tx.amcVisit.updateMany({ where: { contractId: id, skipped: false, ticket: { is: null } }, data: { skipped: true } });
      const tickets = await tx.serviceTicket.findMany({ where: { contractId: id, visitId: { not: null }, status: { in: ['OPEN', 'SCHEDULED', 'RESCHEDULE'] } }, select: { id: true } });
      await tx.serviceTicket.updateMany({ where: { id: { in: tickets.map((t) => t.id) } }, data: { status: 'CANCELLED', cancelReason: `AMC ${c.code} cancelled` } });
      for (const t of tickets) await tx.ticketEvent.create({ data: { companyId: auth.companyId, ticketId: t.id, userId: auth.id, text: `Cancelled: AMC ${c.code} was cancelled` } });
      await tx.projectEvent.create({ data: { companyId: auth.companyId, projectId: c.projectId, userId: auth.id, text: `AMC ${c.code} cancelled: ${dto.reason.trim()}` } });
      return { ok: true, ticketsCancelled: tickets.length };
    });
  }

  // ───── Sites ─────

  /** Completed projects and the state of their AMC. */
  @Get('projects')
  @RequirePermissions('amc.view')
  completed(@Auth() auth: AuthContext, @Query() f: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      const t0 = todayUtc(auth.timezone), soon = addDays(t0, 30);
      const q = f.q?.trim();
      const rows = await tx.project.findMany({
        where: { status: 'COMPLETED', ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }, { city: { contains: q, mode: 'insensitive' } }] }) },
        orderBy: { completedAt: 'desc' }, take: 500,
        select: {
          id: true, code: true, name: true, phone: true, city: true, capacityKw: true, completedAt: true,
          lead: { select: { assignedTo: { select: { name: true } } } },
          amcs: { where: { status: { in: ['ACTIVE', 'EXPIRED'] } }, orderBy: { endDate: 'desc' }, select: { id: true, code: true, status: true, startDate: true, endDate: true, packageName: true } },
          _count: { select: { tickets: { where: { status: { in: [...OPEN_TICKET] } } } } },
        },
      });
      const items = rows.map(({ amcs, lead, _count, ...p }) => {
        const active = amcs.filter((a) => a.status === 'ACTIVE');
        const current = active.find((a) => a.startDate! <= t0) ?? active[0];
        const lastEnd = active.reduce<Date | null>((m, a) => (!m || a.endDate! > m ? a.endDate! : m), null);
        const state = current ? (lastEnd! <= soon ? 'expiring' : 'active') : amcs.length ? 'expired' : 'none';
        return { ...p, salesExec: lead?.assignedTo?.name ?? null, openTickets: _count.tickets, amc: current ?? amcs[0] ?? null, coveredUntil: lastEnd, state };
      });
      const counts = { all: items.length, none: 0, active: 0, expiring: 0, expired: 0 } as Record<string, number>;
      for (const i of items) counts[i.state]++;
      return plain({ items: f.tab && f.tab !== 'all' ? items.filter((i) => i.state === f.tab) : items, counts });
    });
  }

  /** Site picker for raising tickets and adding AMCs: any project that was not cancelled. */
  @Get('sites')
  @RequirePermissions('amc.view', 'tickets.raise', 'amc.manage')
  sites(@Auth() auth: AuthContext, @Query() f: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const q = f.q?.trim();
      const rows = await tx.project.findMany({
        where: {
          status: f.tab === 'completed' ? 'COMPLETED' : { not: 'CANCELLED' },
          ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }, { city: { contains: q, mode: 'insensitive' } }] }),
        },
        orderBy: { createdAt: 'desc' }, take: 15,
        select: { id: true, code: true, name: true, phone: true, city: true, status: true, amcs: { where: { status: { in: ['ACTIVE', 'PLANNED'] as AmcStatus[] } }, select: { code: true, status: true, endDate: true } } },
      });
      return plain(rows);
    });
  }

  /** Everything after-sales on one project (its Service tab). */
  @Get('project/:id')
  @RequirePermissions('amc.view', 'tickets.raise', 'amc.manage')
  project(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      const p = await tx.project.findUnique({ where: { id }, select: { id: true, status: true } });
      if (!p) throw new NotFoundException('Project not found');
      const [contracts, tickets] = await Promise.all([
        tx.amcContract.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, include: { schedule: { select: { skipped: true, ticket: { select: { status: true } } } } } }),
        tx.serviceTicket.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 100, include: { assignedTo: { select: { name: true } } } }),
      ]);
      return plain({
        status: p.status,
        contracts: contracts.map(({ schedule, ...c }) => ({ ...c, visitsTotal: schedule.length || visitCount(c.visits), visitsDone: schedule.filter((v) => v.ticket?.status === 'CLOSED').length })),
        tickets,
      });
    });
  }
}

