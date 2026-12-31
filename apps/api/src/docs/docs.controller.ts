import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma, Project, ProjectStep } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { ownsKey } from '../common/files.controller';
import { notify } from '../common/notify';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { cleanCustom, fieldsOf, fieldStore, FieldDto, ReorderDto } from '../sales/custom-fields';
import { addDocChecklist, completeStep, event, isLocked, syncTriggers, today, type TemplateStep } from '../ops/workflow';
import { checkSlabs, ensureDocsDefaults, quotaUse, subsidyFor, type Slab } from './subsidy';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const person = { select: { id: true, name: true } } as const;
const QUOTA_PERIODS = ['month', 'quarter', 'year'] as const;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const asDate = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(v.slice(0, 10) + 'T00:00:00Z') : null);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

class ListQuery {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(['open', 'done', 'escalated', 'all']) status?: string;
  @IsOptional() @IsString() ownerId?: string; // a user id, or 'none'
  @IsOptional() @IsUUID() schemeId?: string;
  @IsOptional() @IsString() @MaxLength(40) stepKey?: string; // cases whose current docs step is this one
}

class CaseFieldsDto {
  @IsObject() values: Record<string, unknown>;
}

class CaseDto {
  @IsOptional() @nullable() @IsUUID() docsOwnerId?: string | null;
  @IsOptional() @nullable() @IsUUID() subsidySchemeId?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) subsidyExpected?: number | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) subsidyReceived?: number | null;
  @IsOptional() @nullable() @IsDateString() subsidyReceivedOn?: string | null;
}

class ItemDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsOptional() @nullable() @IsUUID() stepId?: string | null;
  @IsOptional() @nullable() @IsUUID() docTypeId?: string | null;
}

class ItemActionDto {
  @IsIn(['request', 'receive', 'not_needed', 'reset']) action: 'request' | 'receive' | 'not_needed' | 'reset';
  @IsOptional() @nullable() @IsUUID() requestedFromId?: string | null;
  @IsOptional() @nullable() @IsDateString() dueOn?: string | null;
  @IsOptional() @nullable() @IsUUID() fileId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
}

class FollowUpDto {
  @IsString() @MinLength(2) @MaxLength(1000) note: string;
  @IsOptional() @nullable() @IsDateString() nextOn?: string | null;
}

class EscalateDto {
  @IsUUID() toId: string;
  @IsString() @MinLength(3) @MaxLength(1000) note: string;
}

class CloseEscalationDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class DocStepDto {
  @IsOptional() @nullable() @IsUUID() ownerId?: string | null;
  @IsOptional() @nullable() @IsDateString() dueDate?: string | null;
}

class DoneDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class FileDto {
  @IsString() @MinLength(1) @MaxLength(160) name: string;
  @IsString() @MaxLength(300) key: string;
}

class DocTypeDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(60) authority?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsBoolean() retired?: boolean;
}

class SlabDto {
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(100000) uptoKw: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) perKw: number;
}

class SchemeDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(1000) description?: string | null;
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => SlabDto) slabs: SlabDto[];
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) maxAmount?: number | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) maxKw?: number | null;
  @IsOptional() @nullable() @IsIn(QUOTA_PERIODS) quotaPeriod?: string | null;
  @IsOptional() @nullable() @IsInt() @Min(0) @Max(100000) quotaCount?: number | null;
  @IsOptional() @IsObject() stepDays?: Record<string, number>;
  @IsOptional() @IsBoolean() active?: boolean;
}

type CaseRow = Project & { steps: (ProjectStep & { owner: { id: string; name: string } | null })[] };

/**
 * Documentation: the paperwork side of each project (KSEB feasibility, net-meter, MNRE portal, bank, subsidy).
 * A case is a project seen through its "docs" track steps; each step carries a document checklist,
 * follow-ups and an escalation.
 */
@RequireModule('documentation')
@Controller('docs')
export class DocsController {
  constructor(private prisma: PrismaService) {}

  /** Pickers for the documentation screens. */
  @Get('meta')
  meta(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureDocsDefaults(tx, auth.companyId);
      const [docTypes, schemes, users, fields] = await Promise.all([
        tx.docType.findMany({ where: { retired: false }, select: { id: true, name: true, authority: true }, orderBy: [{ authority: 'asc' }, { name: 'asc' }] }),
        tx.subsidyScheme.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        fieldsOf(tx, 'doc_case'),
      ]);
      return { docTypes, schemes, users, fields, can: this.can(auth) };
    });
  }

  /** Every case with its paperwork progress: the documentation pipeline. */
  @Get('cases')
  cases(@Auth() auth: AuthContext, @Query() q: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const term = q.q?.trim();
      const where: Prisma.ProjectWhereInput = {
        AND: [
          this.scope(auth),
          { steps: { some: { track: 'docs' } } },
          q.status === 'done' ? { status: 'COMPLETED' } : q.status === 'all' ? {} : { status: { in: ['ACTIVE', 'ON_HOLD'] } },
          q.status === 'escalated' ? { steps: { some: { track: 'docs', escalatedAt: { not: null }, escalationClosedAt: null } } } : {},
          q.ownerId === 'none' ? { docsOwnerId: null } : q.ownerId ? { docsOwnerId: q.ownerId } : {},
          q.schemeId ? { subsidySchemeId: q.schemeId } : {},
          term ? { OR: [{ code: { contains: term, mode: 'insensitive' } }, { name: { contains: term, mode: 'insensitive' } }, { phone: { contains: term } }, { consumerNumber: { contains: term } }, { city: { contains: term, mode: 'insensitive' } }] } : {},
        ],
      };
      const rows = (await tx.project.findMany({
        where,
        include: { steps: { where: { track: 'docs' }, orderBy: { sort: 'asc' }, include: { owner: person } } },
        orderBy: { createdAt: 'desc' },
        take: 300,
      })) as unknown as CaseRow[];
      const [owners, schemes, items] = await Promise.all([
        tx.user.findMany({ where: { id: { in: rows.map((r) => r.docsOwnerId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
        tx.subsidyScheme.findMany({ select: { id: true, name: true } }),
        tx.projectDocItem.groupBy({ by: ['projectId', 'status'], where: { projectId: { in: rows.map((r) => r.id) } }, _count: true }),
      ]);
      const allSteps = await tx.projectStep.findMany({ where: { projectId: { in: rows.map((r) => r.id) } }, select: { projectId: true, key: true, status: true } });
      const now = today(auth.timezone);
      const out = rows.map((p) => {
        const mine = allSteps.filter((s) => s.projectId === p.id);
        const current = p.steps.find((s) => s.status === 'PENDING');
        const count = (st: string) => items.find((i) => i.projectId === p.id && i.status === st)?._count ?? 0;
        return {
          id: p.id, code: p.code, name: p.name, city: p.city, district: p.district, status: p.status, capacityKw: p.capacityKw, consumerNumber: p.consumerNumber, startDate: p.startDate,
          docsOwner: owners.find((o) => o.id === p.docsOwnerId) ?? null,
          scheme: schemes.find((s) => s.id === p.subsidySchemeId) ?? null,
          subsidyExpected: p.subsidyExpected, subsidyReceived: p.subsidyReceived,
          steps: p.steps.length, done: p.steps.filter((s) => s.status !== 'PENDING').length,
          current: current ? { id: current.id, key: current.key, name: current.name, dueDate: current.dueDate, owner: current.owner, locked: isLocked(current, mine), overdue: !!current.dueDate && current.dueDate < now } : null,
          escalated: p.steps.some((s) => s.escalatedAt && !s.escalationClosedAt),
          docs: { outstanding: count('OUTSTANDING'), requested: count('REQUESTED'), received: count('RECEIVED') },
        };
      }).filter((c) => !q.stepKey || c.current?.key === q.stepKey);
      // Stage columns for the pipeline: docs steps in template order.
      const stages = [...new Map(rows.flatMap((p) => p.steps.map((s) => [s.key, { key: s.key, name: s.name, sort: s.sort }] as const))).values()].sort((a, b) => a.sort - b.sort);
      return plain({ items: out, stages, can: this.can(auth) });
    });
  }

  /** One case: its docs steps with their checklists, follow-ups and escalation, and the project's files. */
  @Get('cases/:id')
  one(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const [steps, items, followUps, files, scheme, owner, manager, events] = await Promise.all([
        tx.projectStep.findMany({ where: { projectId: id }, orderBy: { sort: 'asc' }, include: { owner: person, doneBy: person, escalatedTo: person } }),
        tx.projectDocItem.findMany({ where: { projectId: id }, orderBy: { createdAt: 'asc' }, include: { requestedFrom: person, file: { select: { id: true, name: true, key: true } }, docType: { select: { authority: true } } } }),
        tx.stepFollowUp.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, include: { user: person } }),
        tx.projectDocument.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, key: true, createdAt: true } }),
        p.subsidySchemeId ? tx.subsidyScheme.findUnique({ where: { id: p.subsidySchemeId } }) : null,
        p.docsOwnerId ? tx.user.findUnique({ where: { id: p.docsOwnerId }, select: { id: true, name: true } }) : null,
        p.managerId ? tx.user.findUnique({ where: { id: p.managerId }, select: { id: true, name: true } }) : null,
        tx.projectEvent.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, take: 30, include: { user: person } }),
      ]);
      const ids = [...new Set(items.flatMap((i) => [i.requestedById, i.receivedById]).concat(steps.map((s) => s.escalatedById)).filter((x): x is string => !!x))];
      const names = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const nameOf = (x: string | null) => names.find((n) => n.id === x)?.name ?? null;
      const now = today(auth.timezone);
      const docs = steps.filter((s) => s.track === 'docs');
      return plain({
        project: {
          id: p.id, code: p.code, name: p.name, phone: p.phone, email: p.email, address: p.address, city: p.city, district: p.district, state: p.state, status: p.status,
          capacityKw: p.capacityKw, systemType: p.systemType, consumerNumber: p.consumerNumber, ksebPhone: p.ksebPhone, startDate: p.startDate, targetDate: p.targetDate,
          financing: p.financing, loanBank: p.loanBank, loanStatus: p.loanStatus,
          subsidySchemeId: p.subsidySchemeId, subsidyExpected: p.subsidyExpected, subsidyReceived: p.subsidyReceived, subsidyReceivedOn: p.subsidyReceivedOn,
          docsOwner: owner, manager, docFields: p.docFields,
        },
        scheme: scheme && { id: scheme.id, name: scheme.name, calculated: subsidyFor(scheme, p.capacityKw?.toNumber()) },
        steps: docs.map((s) => ({
          id: s.id, key: s.key, name: s.name, status: s.status, dueDate: s.dueDate, doneAt: s.doneAt, doneBy: s.doneBy, note: s.note, owner: s.owner,
          locked: isLocked(s, steps), overdue: s.status === 'PENDING' && !!s.dueDate && s.dueDate < now,
          waitingOn: s.dependsOn.map((k) => steps.find((x) => x.key === k)).filter((x) => x && x.status === 'PENDING').map((x) => x!.name),
          escalation: s.escalatedAt ? { at: s.escalatedAt, note: s.escalationNote, by: nameOf(s.escalatedById), to: s.escalatedTo, closedAt: s.escalationClosedAt } : null,
          items: items.filter((i) => i.stepId === s.id).map((i) => ({ ...i, requestedBy: nameOf(i.requestedById), receivedBy: nameOf(i.receivedById) })),
          followUps: followUps.filter((f) => f.stepId === s.id),
          canWork: this.mayWork(auth, p, s),
          // Payment steps tick themselves once the money is confirmed; nobody marks them done by hand.
          paidBy: s.paymentKey && p.value.toNumber() > 0
            ? ((p.paymentPlan as { key: string; label: string }[] | null) ?? []).find((x) => x.key === s.paymentKey)?.label ?? s.paymentKey
            : null,
        })),
        otherItems: items.filter((i) => !i.stepId || !docs.some((s) => s.id === i.stepId)).map((i) => ({ ...i, requestedBy: nameOf(i.requestedById), receivedBy: nameOf(i.receivedById) })),
        work: steps.filter((s) => s.track === 'work').map((s) => ({ name: s.name, status: s.status, doneAt: s.doneAt })),
        files,
        events,
        can: { ...this.can(auth), work: this.mayWork(auth, p) },
      });
    });
  }

  /** Who runs the case, and its subsidy. */
  @Patch('cases/:id')
  @RequirePermissions('docs.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CaseDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const changes: string[] = [];
      if (dto.docsOwnerId !== undefined && dto.docsOwnerId !== p.docsOwnerId) {
        if (dto.docsOwnerId) await this.checkUser(tx, dto.docsOwnerId);
        const who = dto.docsOwnerId ? (await tx.user.findUnique({ where: { id: dto.docsOwnerId } }))?.name : 'nobody';
        changes.push(`documentation given to ${who}`);
        await notify(tx, auth.companyId, auth.id, [dto.docsOwnerId], { kind: 'docs_case', title: `Documentation: ${p.code}`, body: `${p.name}${p.city ? `, ${p.city}` : ''}`, link: `/docs/cases/${id}` });
      }
      let expected = dto.subsidyExpected;
      if (dto.subsidySchemeId !== undefined && dto.subsidySchemeId !== p.subsidySchemeId) {
        if (dto.subsidySchemeId) {
          const s = await tx.subsidyScheme.findFirst({ where: { id: dto.subsidySchemeId, active: true } });
          if (!s) throw new BadRequestException('Pick an active subsidy scheme');
          const use = await quotaUse(tx, s, id);
          const room = use.full && p.leadId
            ? await tx.approvalRequest.findFirst({ where: { type: 'SUBSIDY_ROOM', leadId: p.leadId, status: 'APPROVED', data: { path: ['schemeId'], equals: s.id } } })
            : null;
          if (use.full && !room) throw new BadRequestException(`${s.name} has used all ${use.limit} places for this period. Raise a subsidy room request, or pick another scheme.`);
          if (room) changes.push('subsidy room approved');
          if (expected === undefined) expected = subsidyFor(s, p.capacityKw?.toNumber());
          // The scheme's deadlines move the due dates of the paperwork steps still to do.
          const days = (s.stepDays ?? {}) as Record<string, number>;
          if (p.startDate && Object.keys(days).length) {
            for (const [key, n] of Object.entries(days)) {
              await tx.projectStep.updateMany({ where: { projectId: id, key, status: 'PENDING' }, data: { dueDate: addDays(p.startDate, Number(n) || 0) } });
            }
          }
          changes.push(`subsidy scheme ${s.name}`);
        } else changes.push('subsidy scheme removed');
      }
      if (dto.subsidyReceived !== undefined && dto.subsidyReceived !== (p.subsidyReceived?.toNumber() ?? null)) changes.push(dto.subsidyReceived != null ? `subsidy received ₹${dto.subsidyReceived.toLocaleString('en-IN')}` : 'subsidy received cleared');
      const updated = await tx.project.update({
        where: { id },
        data: {
          docsOwnerId: dto.docsOwnerId, subsidySchemeId: dto.subsidySchemeId,
          subsidyExpected: expected, subsidyReceived: dto.subsidyReceived,
          subsidyReceivedOn: asDate(dto.subsidyReceivedOn) ?? (dto.subsidyReceived != null && !p.subsidyReceivedOn ? today(auth.timezone) : undefined),
        },
      });
      if (changes.length) await event(tx, auth.companyId, id, auth.id, changes.join(', '));
      return plain(updated);
    });
  }

  /** The company's own case fields (application numbers, portal IDs…), filled in by whoever runs the case. */
  @Patch('cases/:id/fields')
  caseFields(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CaseFieldsDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (!this.mayWork(auth, p)) throw new ForbiddenException('Only the case owner or a documentation manager can change these');
      const defs = await fieldsOf(tx, 'doc_case');
      const values = cleanCustom(defs, dto.values, false);
      const before = (p.docFields ?? {}) as Record<string, unknown>;
      const changed = defs.filter((d) => d.key in values && values[d.key] !== (before[d.key] ?? null)).map((d) => d.label);
      const merged = Object.fromEntries(Object.entries({ ...before, ...values }).filter(([, v]) => v !== null));
      await tx.project.update({ where: { id }, data: { docFields: merged as Prisma.InputJsonObject } });
      if (changed.length) await event(tx, auth.companyId, id, auth.id, `updated ${changed.join(', ')}`);
      return { docFields: merged };
    });
  }

  /** Give a paperwork step to someone or move its due date. */
  @Patch('cases/:id/steps/:stepId')
  @RequirePermissions('docs.manage')
  step(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DocStepDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const s = await this.docStep(tx, id, stepId);
      if (dto.ownerId) await this.checkUser(tx, dto.ownerId);
      const updated = await tx.projectStep.update({ where: { id: stepId }, data: { ownerId: dto.ownerId, dueDate: asDate(dto.dueDate) } });
      const changes: string[] = [];
      if (dto.ownerId !== undefined && dto.ownerId !== s.ownerId) {
        changes.push(`given to ${dto.ownerId ? (await tx.user.findUnique({ where: { id: dto.ownerId } }))?.name : 'nobody'}`);
        await notify(tx, auth.companyId, auth.id, [dto.ownerId], { kind: 'step_assigned', title: `${s.name} · ${p.code}`, body: p.name, link: `/docs/cases/${id}` });
      }
      if (dto.dueDate !== undefined && day(asDate(dto.dueDate)) !== day(s.dueDate)) changes.push(`due ${dto.dueDate ?? 'date removed'}`);
      if (changes.length) await event(tx, auth.companyId, id, auth.id, `${s.name}: ${changes.join(', ')}`);
      return plain(updated);
    });
  }

  @Post('cases/:id/steps/:stepId/done')
  done(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DoneDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const steps = await tx.projectStep.findMany({ where: { projectId: id } });
      const s = steps.find((x) => x.id === stepId && x.track === 'docs');
      if (!s) throw new NotFoundException('Step not found');
      if (!this.mayWork(auth, p, s)) throw new ForbiddenException('Only the person this step is given to, the case owner or a documentation manager can mark it done');
      await completeStep(tx, auth, p, steps, s, dto.note);
      await syncTriggers(tx, auth.companyId, id, auth.id);
      return { ok: true };
    });
  }

  /** Fill in the checklist from the workflow template (for projects made before the checklist was set up). */
  @Post('cases/:id/sync-checklist')
  @RequirePermissions('docs.manage')
  sync(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const t = p.templateId ? await tx.workflowTemplate.findUnique({ where: { id: p.templateId } }) : null;
      if (!t) throw new BadRequestException('This project has no workflow template');
      const added = await addDocChecklist(tx, auth.companyId, id, t.steps as unknown as TemplateStep[]);
      if (added) await event(tx, auth.companyId, id, auth.id, `Document checklist loaded: ${added} document${added === 1 ? '' : 's'}`);
      return { added };
    });
  }

  @Post('cases/:id/items')
  addItem(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const s = dto.stepId ? await this.docStep(tx, id, dto.stepId) : null;
      if (!this.mayWork(auth, p, s ?? undefined)) throw new ForbiddenException('You do not work on this case');
      if (dto.docTypeId && !(await tx.docType.findFirst({ where: { id: dto.docTypeId } }))) throw new BadRequestException('Unknown document type');
      const item = await tx.projectDocItem.create({ data: { companyId: auth.companyId, projectId: id, stepId: s?.id ?? null, docTypeId: dto.docTypeId ?? null, name: dto.name.trim() } });
      return item;
    });
  }

  /** Ask someone to collect a document, record it as received (with the file), or mark it not needed. */
  @Patch('items/:itemId')
  item(@Auth() auth: AuthContext, @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: ItemActionDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const it = await tx.projectDocItem.findUnique({ where: { id: itemId }, include: { step: true } });
      if (!it) throw new NotFoundException('Document not found');
      const p = await this.find(tx, auth, it.projectId);
      const asked = it.requestedFromId === auth.id;
      if (!this.mayWork(auth, p, it.step ?? undefined) && !(asked && dto.action === 'receive')) throw new ForbiddenException('You do not work on this case');
      let data: Prisma.ProjectDocItemUncheckedUpdateInput;
      let text: string;
      if (dto.action === 'request') {
        if (!dto.requestedFromId) throw new BadRequestException('Pick who should collect it');
        await this.checkUser(tx, dto.requestedFromId);
        data = { status: 'REQUESTED', requestedFromId: dto.requestedFromId, requestedById: auth.id, requestedAt: new Date(), dueOn: asDate(dto.dueOn) ?? null, note: dto.note?.trim() || it.note };
        const who = (await tx.user.findUnique({ where: { id: dto.requestedFromId } }))?.name;
        text = `${it.name}: collection requested from ${who}`;
        await notify(tx, auth.companyId, auth.id, [dto.requestedFromId], { kind: 'doc_request', title: `Collect ${it.name}`, body: `${p.code} · ${p.name}${dto.dueOn ? ` · by ${dto.dueOn.slice(0, 10)}` : ''}`, link: `/docs/queue` });
      } else if (dto.action === 'receive') {
        if (dto.fileId && !(await tx.projectDocument.findFirst({ where: { id: dto.fileId, projectId: it.projectId } }))) throw new BadRequestException('That file is not on this project');
        data = { status: 'RECEIVED', fileId: dto.fileId ?? it.fileId, receivedAt: new Date(), receivedById: auth.id, note: dto.note?.trim() || it.note };
        text = `${it.name}: received`;
        await notify(tx, auth.companyId, auth.id, [it.requestedById, it.step?.ownerId, p.docsOwnerId], { kind: 'doc_received', title: `${it.name} received`, body: `${p.code} · ${p.name}`, link: `/docs/cases/${p.id}` });
      } else if (dto.action === 'not_needed') {
        data = { status: 'NOT_NEEDED', note: dto.note?.trim() || it.note };
        text = `${it.name}: not needed${dto.note?.trim() ? ` · ${dto.note.trim()}` : ''}`;
      } else {
        data = { status: 'OUTSTANDING', requestedFromId: null, requestedById: null, requestedAt: null, dueOn: null, receivedAt: null, receivedById: null, fileId: null };
        text = `${it.name}: back to outstanding`;
      }
      const updated = await tx.projectDocItem.update({ where: { id: itemId }, data });
      await event(tx, auth.companyId, it.projectId, auth.id, text);
      return updated;
    });
  }

  @Delete('items/:itemId')
  @RequirePermissions('docs.manage')
  removeItem(@Auth() auth: AuthContext, @Param('itemId', ParseUUIDPipe) itemId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const it = await tx.projectDocItem.findUnique({ where: { id: itemId } });
      if (!it) throw new NotFoundException('Document not found');
      await this.find(tx, auth, it.projectId);
      await tx.projectDocItem.delete({ where: { id: itemId } });
      return { ok: true };
    });
  }

  /** Upload a file to the case (it goes in the project's documents). */
  @Post('cases/:id/files')
  addFile(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FileDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const asked = await tx.projectDocItem.count({ where: { projectId: id, requestedFromId: auth.id } });
      if (!this.mayWork(auth, p) && !asked) throw new ForbiddenException('You do not work on this case');
      if (!ownsKey(auth.companyId, dto.key) || !dto.key.includes('/project/')) throw new BadRequestException('Unknown file');
      const f = await tx.projectDocument.create({ data: { companyId: auth.companyId, projectId: id, name: dto.name.trim(), key: dto.key, uploadedById: auth.id } });
      await event(tx, auth.companyId, id, auth.id, `Document added: ${f.name}`);
      return f;
    });
  }

  /** A remark on a step, and when to chase it next. Logging one closes the earlier follow-ups on the step. */
  @Post('cases/:id/steps/:stepId/follow-ups')
  followUp(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: FollowUpDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const s = await this.docStep(tx, id, stepId);
      if (!this.mayWork(auth, p, s)) throw new ForbiddenException('You do not work on this case');
      const nextOn = asDate(dto.nextOn) ?? null;
      if (nextOn && nextOn < today(auth.timezone)) throw new BadRequestException('The next follow-up cannot be in the past');
      await tx.stepFollowUp.updateMany({ where: { stepId, done: false }, data: { done: true } });
      const f = await tx.stepFollowUp.create({ data: { companyId: auth.companyId, projectId: id, stepId, userId: auth.id, note: dto.note.trim(), nextOn } });
      await event(tx, auth.companyId, id, auth.id, `${s.name}: ${dto.note.trim()}${nextOn ? ` · next follow-up ${day(nextOn)}` : ''}`);
      return f;
    });
  }

  /** The step is stuck: send it up to someone senior. */
  @Post('cases/:id/steps/:stepId/escalate')
  escalate(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: EscalateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const s = await this.docStep(tx, id, stepId);
      if (!this.mayWork(auth, p, s)) throw new ForbiddenException('You do not work on this case');
      if (s.status !== 'PENDING') throw new BadRequestException('This step is already done');
      if (s.escalatedAt && !s.escalationClosedAt) throw new BadRequestException('This step is already escalated');
      if (dto.toId === auth.id) throw new BadRequestException('Escalate to someone else');
      await this.checkUser(tx, dto.toId);
      await tx.projectStep.update({ where: { id: stepId }, data: { escalatedAt: new Date(), escalationNote: dto.note.trim(), escalatedById: auth.id, escalatedToId: dto.toId, escalationClosedAt: null } });
      const who = (await tx.user.findUnique({ where: { id: dto.toId } }))?.name;
      await event(tx, auth.companyId, id, auth.id, `${s.name}: escalated to ${who} · ${dto.note.trim()}`);
      await notify(tx, auth.companyId, auth.id, [dto.toId], { kind: 'escalation', title: `Escalated: ${s.name} · ${p.code}`, body: dto.note.trim(), link: `/docs/cases/${id}` });
      return { ok: true };
    });
  }

  @Post('cases/:id/steps/:stepId/escalation/close')
  closeEscalation(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: CloseEscalationDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const s = await this.docStep(tx, id, stepId);
      if (!s.escalatedAt || s.escalationClosedAt) throw new BadRequestException('This step is not escalated');
      if (s.escalatedToId !== auth.id && s.escalatedById !== auth.id && !auth.permissions.has('docs.manage')) throw new ForbiddenException('Only the person it was escalated to, who raised it, or a documentation manager can close it');
      await tx.projectStep.update({ where: { id: stepId }, data: { escalationClosedAt: new Date() } });
      await event(tx, auth.companyId, id, auth.id, `${s.name}: escalation closed${dto.note?.trim() ? ` · ${dto.note.trim()}` : ''}`);
      await notify(tx, auth.companyId, auth.id, [s.escalatedById, s.ownerId], { kind: 'escalation', title: `Escalation closed: ${s.name} · ${p.code}`, body: dto.note?.trim() || undefined, link: `/docs/cases/${id}` });
      return { ok: true };
    });
  }

  /** My task queue: paperwork steps given to me, follow-ups due, and documents I was asked to collect. */
  @Get('queue')
  queue(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const now = today(auth.timezone);
      const week = addDays(now, 7);
      const proj = { select: { id: true, code: true, name: true, city: true, status: true } } as const;
      const [steps, followUps, requests, recent] = await Promise.all([
        tx.projectStep.findMany({ where: { track: 'docs', ownerId: auth.id, status: 'PENDING', project: { status: 'ACTIVE' } }, include: { project: proj }, orderBy: [{ dueDate: 'asc' }] }),
        tx.stepFollowUp.findMany({
          where: { done: false, nextOn: { lte: week }, project: { status: 'ACTIVE' }, OR: [{ userId: auth.id }, { step: { ownerId: auth.id } }], step: { status: 'PENDING' } },
          include: { project: proj, step: { select: { id: true, name: true } } }, orderBy: { nextOn: 'asc' },
        }),
        tx.projectDocItem.findMany({ where: { requestedFromId: auth.id, status: 'REQUESTED' }, include: { project: proj, step: { select: { name: true } } }, orderBy: [{ dueOn: 'asc' }, { requestedAt: 'asc' }] }),
        tx.projectStep.findMany({ where: { track: 'docs', doneById: auth.id, doneAt: { gte: addDays(now, -30) } }, include: { project: proj }, orderBy: { doneAt: 'desc' }, take: 50 }),
      ]);
      const all = await tx.projectStep.findMany({ where: { projectId: { in: [...new Set(steps.map((s) => s.projectId))] } }, select: { projectId: true, key: true, status: true } });
      const row = (s: (typeof steps)[number]) => ({ id: s.id, name: s.name, dueDate: s.dueDate, project: s.project, locked: isLocked(s, all.filter((x) => x.projectId === s.projectId)), escalated: !!s.escalatedAt && !s.escalationClosedAt });
      const key = (d: Date | null) => day(d) ?? '9999';
      const t = day(now)!;
      return plain({
        overdue: steps.filter((s) => s.dueDate && key(s.dueDate) < t).map(row),
        today: steps.filter((s) => key(s.dueDate) === t).map(row),
        upcoming: steps.filter((s) => !s.dueDate || key(s.dueDate) > t).map(row),
        completed: recent.map((s) => ({ id: s.id, name: s.name, doneAt: s.doneAt, project: s.project })),
        followUps: followUps.map((f) => ({ id: f.id, note: f.note, nextOn: f.nextOn, step: f.step, project: f.project, due: !!f.nextOn && key(f.nextOn) <= t })),
        requests: requests.map((r) => ({ id: r.id, name: r.name, dueOn: r.dueOn, note: r.note, step: r.step, project: r.project, overdue: !!r.dueOn && key(r.dueOn) < t })),
      });
    });
  }

  /** Escalation tracker: open and recently closed escalations on paperwork steps. */
  @Get('escalations')
  escalations(@Auth() auth: AuthContext, @Query('status') status?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const open = status !== 'closed';
      const rows = await tx.projectStep.findMany({
        where: {
          track: 'docs', escalatedAt: { not: null }, escalationClosedAt: open ? null : { not: null },
          project: this.scope(auth),
          ...(!auth.permissions.has('docs.manage') && !auth.permissions.has('docs.view_all') && { OR: [{ escalatedToId: auth.id }, { escalatedById: auth.id }, { ownerId: auth.id }] }),
        },
        include: { project: { select: { id: true, code: true, name: true, city: true } }, escalatedTo: person, owner: person },
        orderBy: open ? { escalatedAt: 'asc' } : { escalationClosedAt: 'desc' },
        take: 200,
      });
      const by = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.escalatedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
      const now = Date.now();
      return rows.map((r) => ({
        stepId: r.id, step: r.name, status: r.status, project: r.project, owner: r.owner, to: r.escalatedTo, by: by.find((u) => u.id === r.escalatedById)?.name ?? null,
        note: r.escalationNote, at: r.escalatedAt, closedAt: r.escalationClosedAt, days: Math.floor((now - r.escalatedAt!.getTime()) / 86_400_000),
        canClose: !r.escalationClosedAt && (r.escalatedToId === auth.id || r.escalatedById === auth.id || auth.permissions.has('docs.manage')),
      }));
    });
  }

  // ---- Case fields ----

  @Get('fields')
  fields(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) => fieldsOf(tx, 'doc_case'));
  }

  @Post('fields')
  @RequirePermissions('docs.settings')
  createField(@Auth() auth: AuthContext, @Body() dto: FieldDto) {
    return this.prisma.tenant(auth.companyId, (tx) => fieldStore.create(tx, auth, 'doc_case', dto));
  }

  @Patch('fields/:fieldId')
  @RequirePermissions('docs.settings')
  updateField(@Auth() auth: AuthContext, @Param('fieldId', ParseUUIDPipe) fieldId: string, @Body() dto: FieldDto) {
    return this.prisma.tenant(auth.companyId, (tx) => fieldStore.update(tx, 'doc_case', fieldId, dto));
  }

  @Post('fields/reorder')
  @RequirePermissions('docs.settings')
  reorderFields(@Auth() auth: AuthContext, @Body() dto: ReorderDto) {
    return this.prisma.tenant(auth.companyId, (tx) => fieldStore.reorder(tx, 'doc_case', dto.ids));
  }

  @Delete('fields/:fieldId')
  @RequirePermissions('docs.settings')
  removeField(@Auth() auth: AuthContext, @Param('fieldId', ParseUUIDPipe) fieldId: string) {
    return this.prisma.tenant(auth.companyId, (tx) => fieldStore.remove(tx, auth, 'doc_case', fieldId));
  }

  // ---- Document catalog ----

  @Get('types')
  types(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureDocsDefaults(tx, auth.companyId);
      const rows = await tx.docType.findMany({ orderBy: [{ retired: 'asc' }, { authority: 'asc' }, { name: 'asc' }], include: { _count: { select: { items: true } } } });
      const templates = await tx.workflowTemplate.findMany({ select: { name: true, steps: true } });
      return rows.map((r) => ({
        ...r, used: r._count.items,
        steps: templates.flatMap((t) => (t.steps as unknown as TemplateStep[]).filter((s) => s.docTypeIds?.includes(r.id)).map((s) => `${t.name}: ${s.name}`)),
      }));
    });
  }

  @Post('types')
  @RequirePermissions('docs.settings')
  createType(@Auth() auth: AuthContext, @Body() dto: DocTypeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.uniqueType(tx, dto.name);
      return tx.docType.create({ data: { companyId: auth.companyId, name: dto.name.trim(), authority: dto.authority?.trim() || null, description: dto.description?.trim() || null, retired: !!dto.retired } });
    });
  }

  @Patch('types/:id')
  @RequirePermissions('docs.settings')
  updateType(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DocTypeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.docType.findUnique({ where: { id } }))) throw new NotFoundException('Document type not found');
      await this.uniqueType(tx, dto.name, id);
      return tx.docType.update({ where: { id }, data: { name: dto.name.trim(), authority: dto.authority?.trim() || null, description: dto.description?.trim() || null, retired: dto.retired } });
    });
  }

  // ---- Subsidy schemes ----

  /** Schemes with how much of this period's quota is used: the subsidy limits page. */
  @Get('schemes')
  schemes(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureDocsDefaults(tx, auth.companyId);
      const rows = await tx.subsidyScheme.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });
      const out = [];
      for (const s of rows) {
        const [use, projects, money] = await Promise.all([
          quotaUse(tx, s),
          tx.project.count({ where: { subsidySchemeId: s.id, status: { not: 'CANCELLED' } } }),
          tx.project.aggregate({ where: { subsidySchemeId: s.id, status: { not: 'CANCELLED' } }, _sum: { subsidyExpected: true, subsidyReceived: true } }),
        ]);
        out.push({ ...s, quota: use, projects, expected: money._sum.subsidyExpected, received: money._sum.subsidyReceived });
      }
      return plain(out);
    });
  }

  @Get('schemes/:id/calc')
  calc(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query('kw') kw: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const s = await tx.subsidyScheme.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Scheme not found');
      const n = Number(kw);
      if (!(n > 0)) throw new BadRequestException('Give the system size in kW');
      return { kw: n, amount: subsidyFor(s, n) };
    });
  }

  @Post('schemes')
  @RequirePermissions('docs.settings')
  createScheme(@Auth() auth: AuthContext, @Body() dto: SchemeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (await tx.subsidyScheme.findFirst({ where: { name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A scheme with this name exists');
      return plain(await tx.subsidyScheme.create({ data: { companyId: auth.companyId, ...(await this.schemeData(tx, dto)) } }));
    });
  }

  @Patch('schemes/:id')
  @RequirePermissions('docs.settings')
  updateScheme(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SchemeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.subsidyScheme.findUnique({ where: { id } }))) throw new NotFoundException('Scheme not found');
      if (await tx.subsidyScheme.findFirst({ where: { id: { not: id }, name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A scheme with this name exists');
      return plain(await tx.subsidyScheme.update({ where: { id }, data: await this.schemeData(tx, dto) }));
    });
  }

  private async schemeData(_tx: Tx, dto: SchemeDto) {
    if ((dto.quotaPeriod == null) !== (dto.quotaCount == null)) throw new BadRequestException('Give both how many projects and per what period, or neither');
    const stepDays: Record<string, number> = {};
    for (const [k, v] of Object.entries(dto.stepDays ?? {})) {
      if (!/^[a-z0-9_]{1,40}$/.test(k)) throw new BadRequestException('Unknown step in the deadlines');
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 730) throw new BadRequestException('Deadlines are whole days from 0 to 730');
      stepDays[k] = n;
    }
    return {
      name: dto.name.trim(), description: dto.description?.trim() || null, slabs: checkSlabs(dto.slabs as Slab[]) as unknown as Prisma.InputJsonValue,
      maxAmount: dto.maxAmount ?? null, maxKw: dto.maxKw ?? null, quotaPeriod: dto.quotaPeriod ?? null, quotaCount: dto.quotaCount ?? null,
      stepDays, active: dto.active ?? true,
    };
  }

  // ---- helpers ----

  private can(auth: AuthContext) {
    return { manage: auth.permissions.has('docs.manage'), settings: auth.permissions.has('docs.settings'), viewAll: this.seesAll(auth) };
  }

  private seesAll(auth: AuthContext) {
    return ['docs.view_all', 'docs.manage', 'projects.view_all', 'projects.manage'].some((k) => auth.permissions.has(k));
  }

  /** Cases the caller sees: all, or those they own, have a paperwork step in, or were asked to collect a document for. */
  private scope(auth: AuthContext): Prisma.ProjectWhereInput {
    if (this.seesAll(auth)) return {};
    return { OR: [{ docsOwnerId: auth.id }, { steps: { some: { track: 'docs', ownerId: auth.id } } }, { docItems: { some: { requestedFromId: auth.id } } }] };
  }

  private mayWork(auth: AuthContext, p: Pick<Project, 'docsOwnerId'>, s?: Pick<ProjectStep, 'ownerId'>) {
    return auth.permissions.has('docs.manage') || p.docsOwnerId === auth.id || (!!s && s.ownerId === auth.id);
  }

  private async find(tx: Tx, auth: AuthContext, id: string) {
    const p = await tx.project.findFirst({ where: { AND: [this.scope(auth), { id }] } });
    if (!p) throw new NotFoundException('Case not found');
    return p;
  }

  private async docStep(tx: Tx, projectId: string, stepId: string) {
    const s = await tx.projectStep.findFirst({ where: { id: stepId, projectId, track: 'docs' } });
    if (!s) throw new NotFoundException('Paperwork step not found');
    return s;
  }

  private async checkUser(tx: Tx, id: string) {
    if (!(await tx.user.findFirst({ where: { id, status: 'ACTIVE' } }))) throw new BadRequestException('That person is not an active user');
  }

  private async uniqueType(tx: Tx, name: string, except?: string) {
    if (await tx.docType.findFirst({ where: { name: { equals: name.trim(), mode: 'insensitive' }, ...(except && { id: { not: except } }) } })) throw new BadRequestException('This document is already in the catalog');
  }
}
