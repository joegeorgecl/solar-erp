import { pickFromLists } from '../inventory/sku-lists';
import { handOver } from './orders.controller';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { todayRange } from '../common/dates';
import { plain } from '../common/decimal';
import { nextCode } from '../common/numbering';
import { checkCustom, cleanCustom, leadFields } from './custom-fields';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { ensureIds } from '../company/helpers';
import { cleanConsumerNumber, normalizePhone } from './defaults';
import { notify } from '../common/notify';
import { assertCanMoveTo } from './closing';
import { leadScope } from './scope';
import { calculateFields } from '../common/formula';
import { ownsKey } from '../common/files.controller';
import { docLabel, MAX_FILES_PER_DOC } from './doc-checklist';

export const GST_CATEGORIES = [
  'Registered Regular', 'Registered Composition', 'Unregistered', 'Consumer', 'SEZ', 'Overseas', 'Deemed Export', 'UIN Holders', 'Tax Deductor', 'Tax Collector', 'Input Service Distributor',
];

const INTENTS = ['HOT', 'WARM', 'COLD'] as const;
const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class LeadFields {
  @IsOptional() @nullable() @IsString() altPhone?: string | null;
  @IsOptional() @nullable() @IsEmail() email?: string | null;
  @IsOptional() @nullable() @IsString() address?: string | null;
  @IsOptional() @nullable() @IsString() city?: string | null;
  @IsOptional() @nullable() @IsString() pincode?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) state?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsOptional() @nullable() @IsUUID() sourceId?: string | null;
  @IsOptional() @IsIn(INTENTS) intent?: (typeof INTENTS)[number];
  @IsOptional() @nullable() @IsString() segment?: string | null;
  @IsOptional() @nullable() @IsString() requirement?: string | null;
  @IsOptional() @nullable() @IsInt() @Min(0) estimatedValue?: number | null;
  @IsOptional() @nullable() @IsDateString() nextFollowUpAt?: string | null;
  /** Company-defined fields, keyed by field key. */
  @IsOptional() @IsObject() custom?: Record<string, unknown>;
  // Solar system
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100000) capacityKw?: number | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) systemType?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) roofType?: string | null;
  @IsOptional() @nullable() @IsInt() @Min(0) monthlyBill?: number | null;
  @IsOptional() @nullable() @IsInt() @Min(0) monthlyUnits?: number | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) subsidy?: string | null;
  @IsOptional() @nullable() @IsBoolean() loanNeeded?: boolean | null;
  @IsOptional() @nullable() @IsUUID() panelProductId?: string | null;
  @IsOptional() @nullable() @IsUUID() inverterProductId?: string | null;
  /** Brands the customer wants, from the company's SKU brand list. */
  @IsOptional() @nullable() @IsString() @MaxLength(60) panelBrand?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) inverterBrand?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) batteryBrand?: string | null;
  // Billing
  @IsOptional() @nullable() @IsIn(GST_CATEGORIES) gstCategory?: string | null;
  /** KSEB consumer number; the section is looked up from digits 3-6. */
  @IsOptional() @nullable() @IsString() @MaxLength(30) consumerNumber?: string | null;
  // Where the site is: a point (typed, from a Maps link or the phone's GPS) and/or the Maps link as pasted.
  @IsOptional() @nullable() @IsNumber() @Min(-90) @Max(90) siteLat?: number | null;
  @IsOptional() @nullable() @IsNumber() @Min(-180) @Max(180) siteLng?: number | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) @Matches(/^https?:\/\/\S+$/, { message: 'Location link must start with http:// or https://' }) locationLink?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9]{2}[A-Z0-9]{13}$/i, { message: 'GSTIN should be 15 letters and digits, like 32ABCDE1234F1Z5' }) gstin?: string | null;
}

class DocumentDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsString() @MaxLength(200) key: string;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
  /** Which file of a paper that needs several (1 = first). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_FILES_PER_DOC) part?: number;
}

class UpdateLeadDto extends LeadFields {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() @MinLength(5, { message: 'Phone number looks too short' }) phone?: string;
}

class CreateLeadDto extends LeadFields {
  @IsString() @MinLength(1) name: string;
  @IsString() @MinLength(5, { message: 'Phone number looks too short' }) phone: string;
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
  @IsOptional() @nullable() @IsUUID() telecallerId?: string | null;
  @IsOptional() @nullable() @IsUUID() managerId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) remark?: string;
  @IsOptional() @IsBoolean() allowDuplicate?: boolean;
}

class StageDto {
  @IsUUID() stageId: string;
  @IsOptional() @IsString() remark?: string;
  @IsOptional() @IsString() lostReason?: string;
}

export const LEAD_ROLES = { executive: 'assignedToId', telecaller: 'telecallerId', manager: 'managerId' } as const;
const ROLE_NAME = { executive: 'Sales executive', telecaller: 'Telecaller', manager: 'Manager' } as const;

class AssignDto {
  @nullable() @IsUUID() assignedToId: string | null;
  /** Which of the lead's people this sets; the sales executive when left out. */
  @IsOptional() @IsIn(Object.keys(LEAD_ROLES)) role?: keyof typeof LEAD_ROLES;
}

class BulkAssignDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) leadIds: string[];
  @nullable() @IsUUID() assignedToId: string | null;
  @IsOptional() @IsIn(Object.keys(LEAD_ROLES)) role?: keyof typeof LEAD_ROLES;
}

class ActivityDto {
  @IsIn(['NOTE', 'CALL', 'VISIT']) type: 'NOTE' | 'CALL' | 'VISIT';
  @IsOptional() @IsString() outcome?: string;
  @IsOptional() @IsString() @MaxLength(4000) remark?: string;
  @IsOptional() @nullable() @IsDateString() nextFollowUpAt?: string | null;
  @IsOptional() @IsIn(INTENTS) intent?: (typeof INTENTS)[number];
  @IsOptional() @IsUUID() stageId?: string;
}

class ImportRow {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() altPhone?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() pincode?: string;
  @IsOptional() @IsString() source?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() intent?: string;
  @IsOptional() @IsString() segment?: string;
  @IsOptional() @IsString() requirement?: string;
  @IsOptional() @IsString() remark?: string;
  @IsOptional() @IsString() assignTo?: string; // user email
  @IsOptional() @IsObject() custom?: Record<string, string>; // custom field key → value
}

class ImportDto {
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => ImportRow) rows: ImportRow[];
  @IsBoolean() commit: boolean;
  @IsOptional() @IsBoolean() skipDuplicates?: boolean;
}

class ListQuery {
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsUUID() regionId?: string;
  @IsOptional() @IsIn(INTENTS) intent?: (typeof INTENTS)[number];
  @IsOptional() @IsString() assignedToId?: string; // a user id, or "none"
  @IsOptional() @IsString() telecallerId?: string; // a user id, or "none"
  @IsOptional() @IsIn(['today', 'overdue', 'upcoming']) due?: string;
  @IsOptional() @IsIn(['open', 'won', 'lost']) status?: string;
  @IsOptional() @IsString() q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) pageSize?: number;
  @IsOptional() @IsIn(['newest', 'oldest', 'updated', 'followup', 'name']) sort?: string;
}

const leadInclude = {
  stage: { select: { id: true, name: true, color: true, kind: true } },
  source: { select: { id: true, name: true } },
  region: { select: { id: true, name: true } },
  assignedTo: { select: { id: true, name: true } },
  telecaller: { select: { id: true, name: true } },
  manager: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.LeadInclude;

const productPick = { select: { id: true, name: true, brand: true, kind: true, capacityKw: true, systemType: true, price: true } } as const;

@RequireModule('sales')
@Controller('sales/leads')
export class LeadsController {
  constructor(private prisma: PrismaService) {}

  /** Filtered, paged list plus counts per stage (for the stage chips). */
  @Get()
  list(@Auth() auth: AuthContext, @Query() q: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const scope = await leadScope(tx, auth);
      const filters = this.filters(q, auth.timezone);
      const where: Prisma.LeadWhereInput = { AND: [scope, filters, q.stageId ? { stageId: q.stageId } : {}] };
      const pageSize = Math.min(q.pageSize ?? 50, 500);
      const page = q.page ?? 1;
      const orderBy: Prisma.LeadOrderByWithRelationInput =
        q.sort === 'oldest' ? { createdAt: 'asc' }
        : q.sort === 'updated' ? { updatedAt: 'desc' }
        : q.sort === 'followup' ? { nextFollowUpAt: { sort: 'asc', nulls: 'last' } }
        : q.sort === 'name' ? { name: 'asc' }
        : { createdAt: 'desc' };

      const [items, total, byStage, dueToday, overdue] = await Promise.all([
        tx.lead.findMany({ where, include: leadInclude, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
        tx.lead.count({ where }),
        tx.lead.groupBy({ by: ['stageId'], where: { AND: [scope, filters] }, _count: true }),
        tx.lead.count({ where: { AND: [scope, this.dueWhere('today', auth.timezone)] } }),
        tx.lead.count({ where: { AND: [scope, this.dueWhere('overdue', auth.timezone)] } }),
      ]);
      return {
        items,
        total,
        page,
        pageSize,
        stageCounts: Object.fromEntries(byStage.map((s) => [s.stageId, s._count])),
        dueToday,
        overdue,
      };
    });
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await this.findVisible(tx, auth, id, {
        ...leadInclude,
        activities: { orderBy: { createdAt: 'desc' }, take: 200, include: { user: { select: { id: true, name: true } } } },
        tasks: { orderBy: [{ status: 'asc' }, { dueAt: 'asc' }], include: { assignedTo: { select: { id: true, name: true } }, createdBy: { select: { id: true, name: true } } } },
        quotes: { orderBy: { createdAt: 'desc' }, select: { id: true, number: true, title: true, status: true, total: true, createdAt: true } },
        project: { select: { id: true, code: true, status: true } },
        panelProduct: productPick,
        inverterProduct: productPick,
        documents: { orderBy: [{ createdAt: 'asc' }, { part: 'asc' }], select: { id: true, name: true, part: true, key: true, fileName: true, createdAt: true, uploadedBy: { select: { id: true, name: true } } } },
        visits: { orderBy: { scheduledAt: 'desc' }, take: 50, select: { id: true, purpose: true, status: true, scheduledAt: true, checkInAt: true, checkOutAt: true, checkInDistance: true, outcome: true, photos: true, assignedTo: { select: { id: true, name: true } } } },
      });
      // Other leads with the same phone, so duplicates are easy to spot.
      const duplicates = await tx.lead.findMany({
        where: { AND: [await leadScope(tx, auth), { id: { not: lead.id } }, { OR: [{ phone: lead.phone }, ...(lead.consumerNumber ? [{ consumerNumber: lead.consumerNumber }] : [])] }] },
        select: { id: true, code: true, name: true, phone: true, consumerNumber: true, stage: { select: { name: true } }, createdAt: true },
        take: 10,
      });
      // Calculated fields use the accepted quote, or else the newest one.
      const quote = await tx.quote.findFirst({ where: { leadId: id, status: { notIn: ['DECLINED', 'REJECTED'] } }, orderBy: [{ decidedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], select: { total: true, capacityKw: true, status: true } });
      const best = (await tx.quote.findFirst({ where: { leadId: id, status: 'ACCEPTED' }, select: { total: true, capacityKw: true } })) ?? quote;
      const calculated = calculateFields(await leadFields(tx), lead, best);
      const ksebSection = lead.sectionCode ? await tx.ksebSection.findUnique({ where: { companyId_code: { companyId: auth.companyId, code: lead.sectionCode } }, select: { code: true, name: true } }) : null;
      return plain({ ...lead, duplicates, calculated, ksebSection });
    });
  }

  @Post()
  @RequirePermissions('leads.create')
  create(@Auth() auth: AuthContext, @Body() dto: CreateLeadDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkLeadLimit(tx, auth.companyId, 1);
      const phone = normalizePhone(dto.phone);
      if (!dto.allowDuplicate) {
        const existing = await tx.lead.findFirst({ where: { phone }, select: { id: true, code: true, name: true } });
        if (existing) throw new ConflictException({ statusCode: 409, message: `A lead with this phone already exists: ${existing.code} ${existing.name}`, duplicate: existing });
      }
      await this.checkRefs(tx, dto);
      const custom = cleanCustom(await leadFields(tx), dto.custom, true);

      let assignedToId = dto.assignedToId;
      if (assignedToId === undefined) assignedToId = await this.autoAssign(tx, dto.sourceId ?? null, dto.regionId ?? null);
      // Choosing someone else needs leads.assign. Automatic rules may hand it to anyone; the creator still sees leads they made.
      if (dto.assignedToId && dto.assignedToId !== auth.id && !auth.permissions.has('leads.assign')) {
        throw new ForbiddenException('You can only create leads for yourself');
      }
      for (const id of [dto.telecallerId, dto.managerId]) {
        if (id && id !== auth.id && !auth.permissions.has('leads.assign')) throw new ForbiddenException('You can only create leads for yourself');
        await this.checkAssignee(tx, id);
      }
      // Someone who can only see their own leads keeps the lead they just made.
      if (assignedToId === null && !auth.permissions.has('leads.assign')) assignedToId = auth.id;

      const stageId = dto.stageId ?? (await this.defaultStage(tx));
      const code = await nextCode(tx, auth.companyId, 'lead', auth.timezone);
      const { allowDuplicate: _a, remark, stageId: _s, assignedToId: _as, telecallerId, managerId, custom: _c, ...fields } = dto;
      const lead = await tx.lead.create({
        data: {
          ...this.clean(fields),
          custom: custom as Prisma.InputJsonObject,
          name: dto.name.trim(),
          phone,
          companyId: auth.companyId,
          code,
          stageId,
          assignedToId: assignedToId ?? null,
          telecallerId: telecallerId ?? null,
          managerId: managerId ?? null,
          createdById: auth.id,
          latestRemark: remark || null,
          lastActivityAt: new Date(),
        },
        include: leadInclude,
      });
      await this.log(tx, auth, lead.id, 'CREATED', { remark });
      if (lead.assignedToId && lead.assignedToId !== auth.id) {
        await this.log(tx, auth, lead.id, 'ASSIGN', { data: { to: lead.assignedTo?.name, auto: dto.assignedToId === undefined } });
        await this.tellAssignee(tx, auth, lead);
      }
      return lead;
    });
  }

  @Patch(':id')
  @RequirePermissions('leads.edit')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeadDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const before = await this.findVisible(tx, auth, id);
      await this.checkRefs(tx, dto, before);
      const { custom, ...rest } = dto;
      const data = this.clean(rest);
      if (dto.phone) data.phone = normalizePhone(dto.phone);
      if (custom !== undefined) {
        // Only the fields sent are changed; the rest keep their values.
        data.custom = { ...(before.custom as object), ...cleanCustom(await leadFields(tx), custom, false) };
      }
      const lead = await tx.lead.update({ where: { id }, data, include: leadInclude });
      const norm = (v: unknown) => (v instanceof Prisma.Decimal ? v.toNumber() : v ?? '');
      const same = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
      const changed = Object.keys(data).filter((k) => !same((before as any)[k], (data as any)[k]));
      if (changed.length) await this.log(tx, auth, id, 'EDIT', { data: { fields: changed } });
      return lead;
    });
  }

  @Post(':id/stage')
  @RequirePermissions('leads.edit')
  stage(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StageDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await this.findVisible(tx, auth, id, { stage: true });
      const to = await tx.leadStage.findUnique({ where: { id: dto.stageId } });
      if (!to) throw new BadRequestException('Unknown stage');
      if (to.id === lead.stageId) return tx.lead.findUnique({ where: { id }, include: leadInclude });
      await assertCanMoveTo(tx, auth.companyId, to);
      const closing = to.kind !== 'OPEN';
      const updated = await tx.lead.update({
        where: { id },
        data: {
          stageId: to.id,
          closedAt: closing ? new Date() : null,
          lostReason: to.kind === 'LOST' ? dto.lostReason ?? null : null,
          nextFollowUpAt: closing ? null : undefined,
          lastActivityAt: new Date(),
          latestRemark: dto.remark || undefined,
        },
        include: leadInclude,
      });
      await this.log(tx, auth, id, 'STAGE', { remark: dto.remark, data: { from: (lead as any).stage.name, to: to.name, lostReason: dto.lostReason } });
      if (to.kind === 'WON') {
        await handOver(tx, auth.companyId, auth.id, id, null);
        return tx.lead.findUnique({ where: { id }, include: leadInclude });
      }
      return updated;
    });
  }

  @Post(':id/assign')
  @RequirePermissions('leads.assign')
  assign(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.findVisible(tx, auth, id);
      await this.checkAssignee(tx, dto.assignedToId);
      const role = dto.role ?? 'executive';
      const lead = await tx.lead.update({ where: { id }, data: { [LEAD_ROLES[role]]: dto.assignedToId }, include: leadInclude });
      const who = role === 'executive' ? lead.assignedTo : role === 'telecaller' ? lead.telecaller : lead.manager;
      await this.log(tx, auth, id, 'ASSIGN', { data: { to: who?.name ?? 'Nobody', ...(role !== 'executive' && { role: ROLE_NAME[role] }) } });
      await this.tellAssignee(tx, auth, { ...lead, assignedToId: dto.assignedToId });
      return lead;
    });
  }

  @Post('bulk-assign')
  @RequirePermissions('leads.assign')
  bulkAssign(@Auth() auth: AuthContext, @Body() dto: BulkAssignDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkAssignee(tx, dto.assignedToId);
      const visible = await tx.lead.findMany({ where: { AND: [await leadScope(tx, auth), { id: { in: dto.leadIds } }] }, select: { id: true } });
      const ids = visible.map((l) => l.id);
      const role = dto.role ?? 'executive';
      await tx.lead.updateMany({ where: { id: { in: ids } }, data: { [LEAD_ROLES[role]]: dto.assignedToId } });
      const to = dto.assignedToId ? (await tx.user.findUnique({ where: { id: dto.assignedToId }, select: { name: true } }))?.name : 'Nobody';
      await tx.leadActivity.createMany({
        data: ids.map((leadId) => ({ companyId: auth.companyId, leadId, userId: auth.id, type: 'ASSIGN' as const, data: { to, bulk: true, ...(role !== 'executive' && { role: ROLE_NAME[role] }) } })),
      });
      if (ids.length) {
        await notify(tx, auth.companyId, auth.id, [dto.assignedToId], {
          kind: 'lead_assigned', title: `${ids.length} lead${ids.length === 1 ? '' : 's'} assigned to you`, body: `By ${auth.name}`, link: ids.length === 1 ? `/sales/leads/${ids[0]}` : '/sales/leads',
        });
      }
      return { updated: ids.length };
    });
  }

  /** Log a call, visit or note; optionally set the next follow-up, intent or stage at the same time. */
  @Post(':id/activities')
  @RequirePermissions('leads.edit')
  addActivity(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ActivityDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await this.findVisible(tx, auth, id, { stage: true });
      if (!dto.remark && !dto.outcome) throw new BadRequestException('Add a remark or an outcome');
      await this.log(tx, auth, id, dto.type, { outcome: dto.outcome, remark: dto.remark });
      const data: Prisma.LeadUpdateInput = { lastActivityAt: new Date() };
      if (dto.remark) data.latestRemark = dto.remark;
      if (dto.nextFollowUpAt !== undefined) data.nextFollowUpAt = dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null;
      if (dto.intent) data.intent = dto.intent;
      await tx.lead.update({ where: { id }, data });
      if (dto.stageId && dto.stageId !== lead.stageId) {
        const to = await tx.leadStage.findUnique({ where: { id: dto.stageId } });
        if (!to) throw new BadRequestException('Unknown stage');
        await assertCanMoveTo(tx, auth.companyId, to);
        await tx.lead.update({ where: { id }, data: { stageId: to.id, closedAt: to.kind !== 'OPEN' ? new Date() : null } });
        await this.log(tx, auth, id, 'STAGE', { data: { from: (lead as any).stage.name, to: to.name } });
        if (to.kind === 'WON') await handOver(tx, auth.companyId, auth.id, id, null);
      }
      return tx.lead.findUnique({ where: { id }, include: leadInclude });
    });
  }

  /** Upload (or replace) one paper of the document checklist. The file itself is sent to /files first. */
  @Post(':id/documents')
  @RequirePermissions('leads.edit')
  addDocument(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DocumentDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.findVisible(tx, auth, id);
      if (!ownsKey(auth.companyId, dto.key) || !dto.key.includes('/closure/')) throw new BadRequestException('Unknown file');
      const name = dto.name.trim();
      const part = dto.part ?? 1;
      const data = { key: dto.key, fileName: dto.fileName?.trim() || null, uploadedById: auth.id, createdAt: new Date() };
      const doc = await tx.leadDocument.upsert({
        where: { leadId_name_part: { leadId: id, name, part } },
        create: { companyId: auth.companyId, leadId: id, name, part, ...data },
        update: data,
      });
      await this.log(tx, auth, id, 'EDIT', { data: { fields: [`document: ${docLabel({ name, part })}`] } });
      return doc;
    });
  }

  @Delete(':id/documents/:docId')
  @RequirePermissions('leads.edit')
  removeDocument(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await this.findVisible(tx, auth, id);
      if (lead.closurePending) throw new BadRequestException('The order is waiting for approval; its documents can\'t change now');
      const doc = await tx.leadDocument.findFirst({ where: { id: docId, leadId: id } });
      if (!doc) throw new NotFoundException('Document not found');
      await tx.leadDocument.delete({ where: { id: docId } });
      await this.log(tx, auth, id, 'EDIT', { data: { fields: [`removed document: ${docLabel(doc)}`] } });
      return { ok: true };
    });
  }

  @Delete(':id')
  @RequirePermissions('leads.delete')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await this.findVisible(tx, auth, id);
      await tx.lead.delete({ where: { id } });
      await tx.auditLog.create({ data: { companyId: auth.companyId, userId: auth.id, action: 'lead.delete', entity: 'lead', entityId: id, data: { code: lead.code, name: lead.name } } });
      return { ok: true };
    });
  }

  /**
   * Import from a spreadsheet. The browser reads the CSV and sends rows.
   * commit=false only checks the rows and reports problems; commit=true saves the good ones.
   */
  @Post('import')
  @RequirePermissions('leads.import')
  import(@Auth() auth: AuthContext, @Body() dto: ImportDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const [sources, regions, users, existing, defs] = await Promise.all([
        tx.leadSource.findMany(),
        tx.region.findMany(),
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, email: true } }),
        tx.lead.findMany({ select: { phone: true } }),
        leadFields(tx),
      ]);
      const byName = <T extends { name: string }>(list: T[], v?: string) => (v ? list.find((x) => x.name.toLowerCase() === v.trim().toLowerCase()) : undefined);
      const seen = new Set(existing.map((l) => l.phone));
      const inFile = new Set<string>();

      const results = dto.rows.map((r, i) => {
        const errors: string[] = [];
        const warnings: string[] = [];
        const phone = r.phone ? normalizePhone(r.phone) : '';
        if (!r.name?.trim()) errors.push('Name is missing');
        if (phone.replace('+', '').length < 5) errors.push('Phone is missing or too short');
        if (r.email && !/^\S+@\S+\.\S+$/.test(r.email.trim())) errors.push('Email looks wrong');
        const source = byName(sources, r.source);
        if (r.source && !source) warnings.push(`Unknown source "${r.source}", left empty`);
        const region = byName(regions, r.region);
        if (r.region && !region) warnings.push(`Unknown region "${r.region}", left empty`);
        const intent = r.intent?.trim().toUpperCase();
        if (intent && !INTENTS.includes(intent as any)) warnings.push(`Intent "${r.intent}" should be HOT, WARM or COLD; using WARM`);
        const user = r.assignTo ? users.find((u) => u.email === r.assignTo!.trim().toLowerCase()) : undefined;
        if (r.assignTo && !user) warnings.push(`No active user with email ${r.assignTo}, left unassigned`);
        let duplicate = false;
        if (phone && (seen.has(phone) || inFile.has(phone))) {
          duplicate = true;
          (dto.skipDuplicates ? warnings : errors).push(seen.has(phone) ? 'A lead with this phone already exists' : 'Same phone appears earlier in the file');
        }
        if (phone) inFile.add(phone);
        const custom = checkCustom(defs, r.custom, true);
        errors.push(...custom.errors);
        return { row: i + 1, ok: !errors.length, duplicate, errors, warnings, data: { r, phone, source, region, user, intent, custom: custom.values } };
      });

      const good = results.filter((x) => x.ok && !(x.duplicate && dto.skipDuplicates));
      const summary = { total: results.length, ready: good.length, withErrors: results.filter((x) => !x.ok).length, duplicates: results.filter((x) => x.duplicate).length };
      const report = results.map(({ data: _d, ...rest }) => rest);
      if (!dto.commit) return { ...summary, results: report };

      await this.checkLeadLimit(tx, auth.companyId, good.length);
      if (!auth.permissions.has('leads.assign') && good.some((g) => g.data.user && g.data.user.id !== auth.id)) {
        throw new ForbiddenException('You cannot assign imported leads to other people');
      }
      const stageId = await this.defaultStage(tx);
      const perUser = new Map<string, number>();
      for (const g of good) {
        const { r, phone, source, region, user, intent, custom } = g.data;
        const code = await nextCode(tx, auth.companyId, 'lead', auth.timezone);
        const assignedToId = user?.id ?? (await this.autoAssign(tx, source?.id ?? null, region?.id ?? null)) ?? (auth.permissions.has('leads.assign') ? null : auth.id);
        const lead = await tx.lead.create({
          data: {
            companyId: auth.companyId,
            code,
            name: r.name!.trim(),
            phone,
            altPhone: r.altPhone?.trim() || null,
            email: r.email?.trim() || null,
            address: r.address?.trim() || null,
            city: r.city?.trim() || null,
            pincode: r.pincode?.trim() || null,
            segment: r.segment?.trim() || null,
            requirement: r.requirement?.trim() || null,
            sourceId: source?.id ?? null,
            regionId: region?.id ?? null,
            intent: INTENTS.includes(intent as any) ? (intent as any) : 'WARM',
            stageId,
            assignedToId,
            createdById: auth.id,
            latestRemark: r.remark?.trim() || null,
            lastActivityAt: new Date(),
            custom: custom as Prisma.InputJsonObject,
          },
        });
        await this.log(tx, auth, lead.id, 'CREATED', { remark: r.remark, data: { imported: true } });
        if (assignedToId) perUser.set(assignedToId, (perUser.get(assignedToId) ?? 0) + 1);
      }
      for (const [userId, n] of perUser) {
        await notify(tx, auth.companyId, auth.id, [userId], { kind: 'lead_assigned', title: `${n} imported lead${n === 1 ? '' : 's'} assigned to you`, body: `By ${auth.name}`, link: '/sales/leads' });
      }
      return { ...summary, imported: good.length, results: report };
    });
  }

  // ── helpers ──

  private filters(q: ListQuery, tz: string): Prisma.LeadWhereInput {
    const and: Prisma.LeadWhereInput[] = [];
    if (q.sourceId) and.push({ sourceId: q.sourceId });
    if (q.regionId) and.push({ regionId: q.regionId });
    if (q.intent) and.push({ intent: q.intent });
    if (q.assignedToId) and.push({ assignedToId: q.assignedToId === 'none' ? null : q.assignedToId });
    if (q.telecallerId) and.push({ telecallerId: q.telecallerId === 'none' ? null : q.telecallerId });
    if (q.due) and.push(this.dueWhere(q.due, tz));
    if (q.status) and.push({ stage: { kind: q.status.toUpperCase() as any } });
    if (q.q?.trim()) {
      const s = q.q.trim();
      const digits = s.replace(/\D/g, '');
      and.push({
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { code: { contains: s, mode: 'insensitive' } },
          { email: { contains: s, mode: 'insensitive' } },
          { city: { contains: s, mode: 'insensitive' } },
          ...(digits.length >= 3 ? [{ phone: { contains: digits } }, { consumerNumber: { contains: digits } }] : []),
        ],
      });
    }
    return { AND: and };
  }

  private dueWhere(due: string, tz: string): Prisma.LeadWhereInput {
    const { start, end } = todayRange(tz);
    const open = { stage: { kind: 'OPEN' as const } };
    if (due === 'today') return { ...open, nextFollowUpAt: { gte: start, lt: end } };
    if (due === 'overdue') return { ...open, nextFollowUpAt: { lt: start } };
    return { ...open, nextFollowUpAt: { gte: end } };
  }

  private async findVisible<I extends Prisma.LeadInclude>(tx: Tx, auth: AuthContext, id: string, include?: I) {
    const lead = await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id }] }, include });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead as Prisma.LeadGetPayload<{ include: I }>;
  }

  private clean(dto: LeadFields & { name?: string; phone?: string }) {
    const data: Record<string, any> = {};
    for (const [k, v] of Object.entries(dto)) {
      if (v === undefined) continue;
      if (k === 'nextFollowUpAt') data[k] = v ? new Date(v as string) : null;
      else data[k] = typeof v === 'string' ? v.trim() || null : v;
    }
    if (data.email) data.email = String(data.email).toLowerCase();
    if (data.gstin) data.gstin = String(data.gstin).toUpperCase();
    if (('siteLat' in data || 'siteLng' in data) && (!('siteLat' in data && 'siteLng' in data) || (data.siteLat == null) !== (data.siteLng == null))) {
      throw new BadRequestException('Give both latitude and longitude of the site, or neither');
    }
    if ('consumerNumber' in data) {
      const c = cleanConsumerNumber(data.consumerNumber);
      data.consumerNumber = c?.consumerNumber ?? null;
      data.sectionCode = c?.sectionCode ?? null;
    }
    return data;
  }

  private tellAssignee(tx: Tx, auth: AuthContext, lead: { id: string; code: string; name: string; assignedToId: string | null }) {
    return notify(tx, auth.companyId, auth.id, [lead.assignedToId], {
      kind: 'lead_assigned', title: `Lead assigned to you: ${lead.code} ${lead.name}`, body: `By ${auth.name}`, link: `/sales/leads/${lead.id}`,
    });
  }

  private async checkRefs(
    tx: Tx,
    dto: { regionId?: string | null; sourceId?: string | null; stageId?: string; panelProductId?: string | null; inverterProductId?: string | null; panelBrand?: string | null; inverterBrand?: string | null; batteryBrand?: string | null },
    before?: { panelBrand: string | null; inverterBrand: string | null; batteryBrand: string | null },
  ) {
    // Brands must come from the SKU brand list (kept as spelled there); a brand the lead already has may stay.
    const keys = ['panelBrand', 'inverterBrand', 'batteryBrand'] as const;
    if (keys.some((k) => dto[k])) {
      const lists = await tx.company.findFirstOrThrow({ select: { itemCategories: true, itemBrands: true } });
      for (const k of keys) dto[k] = pickFromLists(lists, { brand: dto[k] }, before && { category: null, brand: before[k] }).brand;
    }
    for (const [id, kind] of [[dto.panelProductId, 'PANEL'], [dto.inverterProductId, 'INVERTER']] as const) {
      if (!id) continue;
      const p = await tx.product.findUnique({ where: { id }, select: { kind: true } });
      if (!p) throw new BadRequestException('Unknown product');
      if (p.kind !== kind) throw new BadRequestException(`That product is not marked as ${kind === 'PANEL' ? 'a panel' : 'an inverter'}`);
    }
    await ensureIds(tx.region, dto.regionId ? [dto.regionId] : [], 'region');
    await ensureIds(tx.leadSource, dto.sourceId ? [dto.sourceId] : [], 'source');
    await ensureIds(tx.leadStage, dto.stageId ? [dto.stageId] : [], 'stage');
  }

  private async checkAssignee(tx: Tx, userId: string | null | undefined) {
    if (!userId) return;
    const u = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
    if (!u) throw new BadRequestException('Unknown user');
    if (u.status !== 'ACTIVE') throw new BadRequestException('That user is deactivated');
  }

  private async checkLeadLimit(tx: Tx, companyId: string, adding: number) {
    const c = await tx.company.findUniqueOrThrow({ where: { id: companyId }, include: { plan: true } });
    const used = await tx.lead.count();
    if (used + adding > c.plan.maxLeads) {
      throw new ForbiddenException(`Your ${c.plan.name} plan allows ${c.plan.maxLeads.toLocaleString('en-IN')} leads and ${used.toLocaleString('en-IN')} are used. Upgrade your plan to add more.`);
    }
  }

  private async defaultStage(tx: Tx) {
    const s = (await tx.leadStage.findFirst({ where: { isDefault: true } })) ?? (await tx.leadStage.findFirst({ orderBy: { sortOrder: 'asc' } }));
    if (!s) throw new BadRequestException('No lead stages set up. Add one under Sales settings.');
    return s.id;
  }

  private autoAssign(tx: Tx, sourceId: string | null, regionId: string | null) {
    return autoAssignLead(tx, sourceId, regionId);
  }

  private log(tx: Tx, auth: AuthContext, leadId: string, type: 'CREATED' | 'NOTE' | 'CALL' | 'VISIT' | 'STAGE' | 'ASSIGN' | 'EDIT', x: { outcome?: string; remark?: string; data?: object } = {}) {
    return tx.leadActivity.create({
      data: { companyId: auth.companyId, leadId, userId: auth.id, type, outcome: x.outcome || null, remark: x.remark || null, data: (x.data as any) ?? undefined },
    });
  }
}

/** First matching active rule hands the lead to the next person in its list (round robin). */
export async function autoAssignLead(tx: Tx, sourceId: string | null, regionId: string | null): Promise<string | null> {
  const rules = await tx.assignmentRule.findMany({
    where: {
      active: true,
      AND: [{ OR: [{ sourceId: null }, { sourceId }] }, { OR: [{ regionId: null }, { regionId }] }],
    },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  // The most specific rule wins: source and region > one of them > a catch-all. Ties keep their order.
  const specificity = (r: { sourceId: string | null; regionId: string | null }) => (r.sourceId ? 1 : 0) + (r.regionId ? 1 : 0);
  rules.sort((a, b) => specificity(b) - specificity(a));
  for (const rule of rules) {
    const active = await tx.user.findMany({ where: { id: { in: rule.userIds }, status: 'ACTIVE' }, select: { id: true } });
    const pool = rule.userIds.filter((id) => active.some((a) => a.id === id));
    if (!pool.length) continue;
    const pick = pool[rule.cursor % pool.length];
    await tx.assignmentRule.update({ where: { id: rule.id }, data: { cursor: { increment: 1 } } });
    return pick;
  }
  return null;
}
