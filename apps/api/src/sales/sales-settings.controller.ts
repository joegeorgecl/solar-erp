import { plain } from '../common/decimal';
import { FORMULA_VARIABLES } from '../common/formula';
import { GST_CATEGORIES } from './leads.controller';
import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, ArrayUnique, IsArray, ValidateNested, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { dayKey, startOfDay, todayRange } from '../common/dates';
import { audit, ensureIds } from '../company/helpers';
import { PrismaService } from '../prisma/prisma.service';
import { ensureSalesDefaults } from './defaults';
import { leadFields } from './custom-fields';
import { leadScope } from './scope';
import { checklistOf } from './doc-checklist';
import { brandsOf } from '../inventory/sku-lists';

const COLORS = ['slate', 'blue', 'cyan', 'indigo', 'violet', 'amber', 'green', 'red'];
const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class KsebSectionRow {
  @IsString() @MaxLength(10) code: string;
  @IsString() @MaxLength(120) name: string;
}

class KsebSectionsDto {
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => KsebSectionRow) rows: KsebSectionRow[];
}

class StageDto {
  @IsString() @MinLength(1) name: string;
  @IsIn(COLORS) color: string;
  @IsIn(['OPEN', 'WON', 'LOST']) kind: 'OPEN' | 'WON' | 'LOST';
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

class ReorderDto {
  @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) ids: string[];
}

class SourceDto {
  @IsString() @MinLength(1) name: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class RuleDto {
  @IsString() @MinLength(1) name: string;
  @IsOptional() @nullable() @IsUUID() sourceId?: string | null;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsArray() @ArrayUnique() @IsUUID('4', { each: true }) userIds: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

/** What the printed proposal shows besides the price. */
class ProposalDto {
  @IsOptional() @IsString() @MaxLength(3000) intro?: string; // cover note above the items
  @IsOptional() @IsString() @MaxLength(3000) warranty?: string; // warranty section
  @IsOptional() @IsString() @MaxLength(2000) bank?: string; // payment / bank details
  @IsOptional() @IsBoolean() showFigures?: boolean; // generation and savings
  @IsOptional() @IsBoolean() showSubsidy?: boolean; // expected subsidy and cost after it
}

class QuoteSettingsDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(8000) quoteTerms?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(365) quoteValidityDays?: number;
  @IsOptional() @ValidateNested() @Type(() => ProposalDto) proposal?: ProposalDto;
}

class RangeQuery {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

@RequireModule('sales')
@Controller('sales')
export class SalesSettingsController {
  constructor(private prisma: PrismaService) {}

  /** Everything the lead screens need for dropdowns, in one call. */
  @Get('meta')
  meta(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureSalesDefaults(tx, auth.companyId); // companies created before Phase 2
      const product = { select: { id: true, name: true, brand: true, capacityKw: true, systemType: true } } as const;
      const [stages, sources, regions, users, fields, panels, inverters, company] = await Promise.all([
        tx.leadStage.findMany({ orderBy: { sortOrder: 'asc' } }),
        tx.leadSource.findMany({ orderBy: { name: 'asc' } }),
        tx.region.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
        tx.user.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
        leadFields(tx),
        tx.product.findMany({ where: { kind: 'PANEL', active: true }, orderBy: [{ brand: 'asc' }, { name: 'asc' }], ...product }),
        tx.product.findMany({ where: { kind: 'INVERTER', active: true }, orderBy: [{ brand: 'asc' }, { capacityKw: 'asc' }, { name: 'asc' }], ...product }),
        tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { closureDocs: true, optionalDocs: true, docFiles: true, itemCategories: true, itemBrands: true } }),
      ]);
      return plain({
        stages, sources, regions, users, fields: fields.filter((f) => f.active), panels, inverters,
        documents: checklistOf(company),
        skuCategories: company.itemCategories, // the SKU lists, for the brands a lead asks for
        skuBrands: brandsOf(company.itemBrands),
        gstCategories: GST_CATEGORIES,
        formulaVariables: FORMULA_VARIABLES,
      });
    });
  }

  // ── KSEB sections ──
  /** The whole list (about 750 rows), so screens can show the section name as the number is typed. */
  @Get('kseb-sections')
  ksebSections(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) => tx.ksebSection.findMany({ orderBy: { name: 'asc' }, select: { code: true, name: true } }));
  }

  /** Replace the list, e.g. from a newer KSEB file. */
  @Put('kseb-sections')
  @RequirePermissions('sales.settings')
  replaceKsebSections(@Auth() auth: AuthContext, @Body() dto: KsebSectionsDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const seen = new Map<string, string>();
      const problems: string[] = [];
      dto.rows.forEach((r, i) => {
        const code = r.code.trim().padStart(4, '0');
        const name = r.name.trim().replace(/\s+/g, ' ');
        if (!/^\d{4}$/.test(code)) problems.push(`Row ${i + 1}: "${r.code}" is not a 4-digit code`);
        else if (!name) problems.push(`Row ${i + 1}: the name is empty`);
        else if (seen.has(code) && seen.get(code) !== name) problems.push(`Code ${code} is given twice (${seen.get(code)}, ${name})`);
        else seen.set(code, name);
      });
      if (problems.length) throw new BadRequestException(problems.slice(0, 20));
      if (!seen.size) throw new BadRequestException('The list is empty');
      await tx.ksebSection.deleteMany();
      await tx.ksebSection.createMany({ data: [...seen].map(([code, name]) => ({ companyId: auth.companyId, code, name })) });
      await audit(tx, auth, 'kseb_sections.replace', 'kseb_section', undefined, { count: seen.size });
      return { count: seen.size };
    });
  }

  // ── Quote settings ──
  @Get('quote-settings')
  quoteSettings(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) =>
      tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { quoteTerms: true, quoteValidityDays: true, proposalSettings: true } }),
    );
  }

  /** companies is read-only for the app role, so this write uses the owner connection, scoped to the caller's company. */
  @Patch('quote-settings')
  @RequirePermissions('sales.settings')
  updateQuoteSettings(@Auth() auth: AuthContext, @Body() dto: QuoteSettingsDto) {
    return this.prisma.admin.company.update({
      where: { id: auth.companyId },
      data: {
        quoteTerms: dto.quoteTerms === undefined ? undefined : dto.quoteTerms?.trim() || null, quoteValidityDays: dto.quoteValidityDays,
        ...(dto.proposal && { proposalSettings: { intro: dto.proposal.intro?.trim() ?? '', warranty: dto.proposal.warranty?.trim() ?? '', bank: dto.proposal.bank?.trim() ?? '', showFigures: dto.proposal.showFigures ?? true, showSubsidy: dto.proposal.showSubsidy ?? true } }),
      },
      select: { quoteTerms: true, quoteValidityDays: true, proposalSettings: true },
    });
  }

  // ── Stages ──
  @Post('stages')
  @RequirePermissions('sales.settings')
  createStage(@Auth() auth: AuthContext, @Body() dto: StageDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const last = await tx.leadStage.aggregate({ _max: { sortOrder: true } });
      if (dto.isDefault) await tx.leadStage.updateMany({ data: { isDefault: false } });
      const s = await tx.leadStage.create({ data: { companyId: auth.companyId, name: dto.name.trim(), color: dto.color, kind: dto.kind, isDefault: !!dto.isDefault, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
      await audit(tx, auth, 'stage.create', 'lead_stage', s.id, { name: s.name });
      return s;
    });
  }

  @Patch('stages/:id')
  @RequirePermissions('sales.settings')
  updateStage(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StageDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const cur = await tx.leadStage.findUniqueOrThrow({ where: { id } });
      if (cur.isDefault && dto.isDefault === false) throw new BadRequestException('Pick another stage as the starting stage first');
      if (dto.isDefault && dto.kind !== 'OPEN') throw new BadRequestException('The starting stage must be an open stage');
      if (dto.isDefault) await tx.leadStage.updateMany({ data: { isDefault: false } });
      const s = await tx.leadStage.update({ where: { id }, data: { name: dto.name.trim(), color: dto.color, kind: dto.kind, isDefault: dto.isDefault ?? cur.isDefault } });
      await audit(tx, auth, 'stage.update', 'lead_stage', id, { name: s.name });
      return s;
    });
  }

  @Post('stages/reorder')
  @RequirePermissions('sales.settings')
  reorder(@Auth() auth: AuthContext, @Body() dto: ReorderDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureIds(tx.leadStage, dto.ids, 'stage');
      await Promise.all(dto.ids.map((id, i) => tx.leadStage.update({ where: { id }, data: { sortOrder: i } })));
      return { ok: true };
    });
  }

  @Delete('stages/:id')
  @RequirePermissions('sales.settings')
  deleteStage(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const s = await tx.leadStage.findUniqueOrThrow({ where: { id }, include: { _count: { select: { leads: true } } } });
      if (s.isDefault) throw new BadRequestException('This is the starting stage for new leads. Pick another starting stage first.');
      if (s._count.leads) throw new BadRequestException(`${s._count.leads} lead(s) are in this stage. Move them first.`);
      await tx.leadStage.delete({ where: { id } });
      await audit(tx, auth, 'stage.delete', 'lead_stage', id, { name: s.name });
      return { ok: true };
    });
  }

  // ── Sources ──
  @Post('sources')
  @RequirePermissions('sales.settings')
  createSource(@Auth() auth: AuthContext, @Body() dto: SourceDto) {
    return this.prisma.tenant(auth.companyId, (tx) => tx.leadSource.create({ data: { companyId: auth.companyId, name: dto.name.trim(), active: dto.active ?? true } }));
  }

  @Patch('sources/:id')
  @RequirePermissions('sales.settings')
  updateSource(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SourceDto) {
    return this.prisma.tenant(auth.companyId, (tx) => tx.leadSource.update({ where: { id }, data: { name: dto.name.trim(), active: dto.active } }));
  }

  // ── Assignment rules ──
  @Get('rules')
  @RequirePermissions('sales.settings')
  rules(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) => tx.assignmentRule.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }));
  }

  @Post('rules')
  @RequirePermissions('sales.settings')
  createRule(@Auth() auth: AuthContext, @Body() dto: RuleDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRule(tx, dto);
      return tx.assignmentRule.create({ data: { companyId: auth.companyId, name: dto.name.trim(), sourceId: dto.sourceId ?? null, regionId: dto.regionId ?? null, userIds: dto.userIds, active: dto.active ?? true, sortOrder: dto.sortOrder ?? 0 } });
    });
  }

  @Patch('rules/:id')
  @RequirePermissions('sales.settings')
  updateRule(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RuleDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRule(tx, dto);
      return tx.assignmentRule.update({ where: { id }, data: { name: dto.name.trim(), sourceId: dto.sourceId ?? null, regionId: dto.regionId ?? null, userIds: dto.userIds, active: dto.active, sortOrder: dto.sortOrder } });
    });
  }

  @Delete('rules/:id')
  @RequirePermissions('sales.settings')
  deleteRule(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await tx.assignmentRule.delete({ where: { id } });
      return { ok: true };
    });
  }

  private async checkRule(tx: Prisma.TransactionClient, dto: RuleDto) {
    await ensureIds(tx.user, dto.userIds, 'user');
    await ensureIds(tx.leadSource, dto.sourceId ? [dto.sourceId] : [], 'source');
    await ensureIds(tx.region, dto.regionId ? [dto.regionId] : [], 'region');
  }

  // ── Dashboard ──
  /** Numbers for the sales dashboard. Only counts leads the caller may see. Default period: this month. */
  @Get('dashboard')
  @RequirePermissions('sales.dashboard', 'leads.view_all', 'leads.view_team', 'leads.view_own')
  dashboard(@Auth() auth: AuthContext, @Query() q: RangeQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const tz = auth.timezone;
      const now = new Date();
      const { start: today, end: tomorrow } = todayRange(tz);
      // Default period: this calendar month in the company's zone.
      const [y, m] = dayKey(tz, now).split('-').map(Number);
      const from = q.from ? new Date(q.from) : startOfDay(tz, new Date(Date.UTC(y, m - 1, 1, 12)));
      const to = q.to ? new Date(q.to) : startOfDay(tz, new Date(Date.UTC(y, m, 1, 12)));
      const scope = await leadScope(tx, auth);
      const inRange = { createdAt: { gte: from, lt: to } };

      const [created, won, lost, byStage, bySource, byUser, wonByUser, calls, visits, dueToday, overdue, stages, sources, users, daily] = await Promise.all([
        tx.lead.count({ where: { AND: [scope, inRange] } }),
        tx.lead.count({ where: { AND: [scope, { stage: { kind: 'WON' }, closedAt: { gte: from, lt: to } }] } }),
        tx.lead.count({ where: { AND: [scope, { stage: { kind: 'LOST' }, closedAt: { gte: from, lt: to } }] } }),
        tx.lead.groupBy({ by: ['stageId'], where: scope, _count: true }),
        tx.lead.groupBy({ by: ['sourceId'], where: { AND: [scope, inRange] }, _count: true }),
        tx.lead.groupBy({ by: ['assignedToId'], where: { AND: [scope, inRange] }, _count: true }),
        tx.lead.groupBy({ by: ['assignedToId'], where: { AND: [scope, { stage: { kind: 'WON' }, closedAt: { gte: from, lt: to } }] }, _count: true }),
        tx.leadActivity.count({ where: { type: 'CALL', createdAt: { gte: from, lt: to }, lead: scope } }),
        tx.leadActivity.count({ where: { type: 'VISIT', createdAt: { gte: from, lt: to }, lead: scope } }),
        tx.lead.count({ where: { AND: [scope, { stage: { kind: 'OPEN' }, nextFollowUpAt: { gte: today, lt: tomorrow } }] } }),
        tx.lead.count({ where: { AND: [scope, { stage: { kind: 'OPEN' }, nextFollowUpAt: { lt: today } }] } }),
        tx.leadStage.findMany({ orderBy: { sortOrder: 'asc' } }),
        tx.leadSource.findMany(),
        tx.user.findMany({ select: { id: true, name: true } }),
        tx.lead.findMany({ where: { AND: [scope, inRange] }, select: { createdAt: true } }),
      ]);

      // Sales metrics. The funnel follows the leads that came in this period, so each step is a share of the one before.
      const cohort = { AND: [scope, inRange] };
      // A lead that reached a later step counts as past the earlier ones too (a walk-in can be quoted with no visit), so the funnel only narrows.
      const wonW: Prisma.LeadWhereInput = { stage: { kind: 'WON' } };
      const quotedW: Prisma.LeadWhereInput = { OR: [wonW, { quotes: { some: { sentAt: { not: null } } } }] };
      const visitedW: Prisma.LeadWhereInput = { OR: [quotedW, { visits: { some: { status: 'COMPLETED' } } }] };
      const fixedW: Prisma.LeadWhereInput = { OR: [visitedW, { visits: { some: { status: { not: 'CANCELLED' } } } }] };
      const contactedW: Prisma.LeadWhereInput = { OR: [fixedW, { activities: { some: { type: 'CALL', outcome: 'Connected' } } }] };
      const [contacted, visitFixed, visitDone, quoted, wonCohort, wonRows] = await Promise.all([
        tx.lead.count({ where: { AND: [cohort, contactedW] } }),
        tx.lead.count({ where: { AND: [cohort, fixedW] } }),
        tx.lead.count({ where: { AND: [cohort, visitedW] } }),
        tx.lead.count({ where: { AND: [cohort, quotedW] } }),
        tx.lead.count({ where: { AND: [cohort, wonW] } }),
        tx.lead.findMany({ where: { AND: [scope, { stage: { kind: 'WON' }, closedAt: { gte: from, lt: to } }] }, select: { createdAt: true, closedAt: true, estimatedValue: true, assignedToId: true } }),
      ]);
      const share = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
      const sellers = new Set(wonRows.map((w) => w.assignedToId).filter(Boolean)).size;
      const revenue = wonRows.reduce((s, w) => s + (w.estimatedValue ?? 0), 0);
      const referralIds = new Set(sources.filter((s) => /referr?al/i.test(s.name)).map((s) => s.id));
      const referrals = bySource.filter((b) => b.sourceId && referralIds.has(b.sourceId)).reduce((s, b) => s + b._count, 0);
      const metrics = {
        leadToVisit: share(visitFixed, created),
        visitToQuote: share(quoted, visitDone),
        quoteToWon: share(wonCohort, quoted),
        cycleDays: wonRows.length ? Math.round((wonRows.reduce((s, w) => s + (w.closedAt!.getTime() - w.createdAt.getTime()), 0) / wonRows.length / 86_400_000) * 10) / 10 : null,
        revenue,
        revenuePerSeller: sellers ? Math.round(revenue / sellers) : null,
        sellers,
        referralRate: share(referrals, created),
      };
      const stepsIn = [
        { key: 'leads', label: 'New leads', count: created },
        { key: 'contacted', label: 'Reached on the phone', count: contacted },
        { key: 'visit', label: 'Site visit fixed', count: visitFixed },
        { key: 'visited', label: 'Site visit done', count: visitDone },
        { key: 'quoted', label: 'Quote sent', count: quoted },
        { key: 'won', label: 'Won', count: wonCohort },
      ];
      const conversion = stepsIn.map((s, i) => ({ ...s, ofPrevious: i ? share(s.count, stepsIn[i - 1].count) : null, ofLeads: share(s.count, created) }));

      const name = (list: { id: string; name: string }[], id: string | null) => (id ? list.find((x) => x.id === id)?.name ?? 'Unknown' : null);
      const perDay: Record<string, number> = {};
      for (const l of daily) {
        const k = dayKey(tz, l.createdAt);
        perDay[k] = (perDay[k] ?? 0) + 1;
      }
      const days: { date: string; count: number }[] = [];
      // One entry per calendar day from the start of the period up to today (or its end).
      for (let d = from; d < to && d <= now; d = todayRange(tz, d).end) {
        const k = dayKey(tz, d);
        days.push({ date: k, count: perDay[k] ?? 0 });
      }

      return {
        from,
        to,
        kpis: { created, won, lost, conversion: created ? Math.round((won / created) * 1000) / 10 : 0, calls, visits, dueToday, overdue },
        funnel: stages.map((s) => ({ id: s.id, name: s.name, color: s.color, kind: s.kind, count: byStage.find((b) => b.stageId === s.id)?._count ?? 0 })),
        bySource: bySource.map((b) => ({ name: name(sources, b.sourceId) ?? 'No source', count: b._count })).sort((a, b) => b.count - a.count),
        byUser: byUser
          .map((b) => ({ name: name(users, b.assignedToId) ?? 'Unassigned', leads: b._count, won: wonByUser.find((w) => w.assignedToId === b.assignedToId)?._count ?? 0 }))
          .sort((a, b) => b.leads - a.leads),
        daily: days,
        metrics,
        conversion,
      };
    });
  }
}
