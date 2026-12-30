import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsObject, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { ownsKey } from '../common/files.controller';
import { notify } from '../common/notify';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { leadScope } from '../sales/scope';
import { completeStep, createProject, ensureOpsDefaults, event, isLocked, paidTotal, PaymentStage, projectScope, settleStatus, syncTriggers, today } from './workflow';
import { releaseProject } from '../inventory/stock';
import { cancelPlannedAmcs } from '../amc/amc';
import { assertRequiredForms, formsFor, saveResponse } from '../forms/forms';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const ISSUE_TYPES = ['Site not ready', 'Material short or damaged', 'Customer not available', 'Roof or structure problem', 'Utility / approval delay', 'Payment delay', 'Quality defect', 'Safety', 'Other'];

class ProjectDto {
  @IsOptional() @nullable() @IsUUID() leadId?: string | null;
  @IsOptional() @nullable() @IsUUID() templateId?: string | null;
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsString() @MinLength(5) @MaxLength(20) phone: string;
  @IsOptional() @nullable() @IsString() @MaxLength(120) email?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(10) pincode?: string | null;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) segment?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) systemType?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) capacityKw?: number | null;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) value: number;
  @IsOptional() @IsIn(['cash', 'loan']) financing?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(80) loanBank?: string | null;
  @IsOptional() @nullable() @IsUUID() managerId?: string | null;
  @IsOptional() @nullable() @Matches(DATE) startDate?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) notes?: string | null;
}

class UpdateProjectDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MinLength(5) @MaxLength(20) phone?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(120) email?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(10) pincode?: string | null;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) segment?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) systemType?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) capacityKw?: number | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) value?: number;
  @IsOptional() @IsIn(['cash', 'loan']) financing?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(80) loanBank?: string | null;
  @IsOptional() @nullable() @IsUUID() managerId?: string | null;
  @IsOptional() @nullable() @Matches(DATE) targetDate?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) notes?: string | null;
  // Site
  @IsOptional() @nullable() @IsString() @MaxLength(60) state?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) @Matches(/^https?:\/\//, { message: 'Location link must start with http:// or https://' }) locationLink?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) installationType?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) roofType?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) panelCapacityKw?: number | null;
  @IsOptional() @nullable() @IsInt() @Min(0) @Max(200) floors?: number | null;
  @IsOptional() @nullable() @IsInt() @Min(0) @Max(10000000) shadowFreeArea?: number | null;
  @IsOptional() @nullable() @IsBoolean() ugCable?: boolean | null;
  // Order closure
  @IsOptional() @nullable() @Matches(/^\d{6,20}$/, { message: 'Consumer number is digits only' }) consumerNumber?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9+ -]{10,15}$/, { message: 'KSEB phone looks wrong' }) ksebPhone?: string | null;
  @IsOptional() @nullable() @Matches(/^\d{12}$/, { message: 'Aadhaar number is 12 digits' }) aadhaarNumber?: string | null;
  @IsOptional() @nullable() @IsBoolean() ownershipChange?: boolean | null;
  @IsOptional() @nullable() @IsBoolean() nameChange?: boolean | null;
  @IsOptional() @nullable() @IsBoolean() loadChange?: boolean | null;
  @IsOptional() @nullable() @IsBoolean() serviceUpdates?: boolean | null;
  @IsOptional() @nullable() @IsBoolean() paymentReminders?: boolean | null;
  // Loan
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) loanAmount?: number | null;
  @IsOptional() @nullable() @IsIn(['applied', 'sanctioned', 'disbursed', 'rejected']) loanStatus?: string | null;
  @IsOptional() @nullable() @Matches(DATE) loanDisbursedOn?: string | null;
}

class LockDto {
  @IsBoolean() locked: boolean;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

class StatusDto {
  @IsIn(['hold', 'resume', 'cancel']) action: 'hold' | 'resume' | 'cancel';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class StepDto {
  @IsOptional() @nullable() @IsUUID() ownerId?: string | null;
  @IsOptional() @nullable() @Matches(DATE) dueDate?: string | null;
  @IsOptional() @nullable() @Matches(DATE) plannedFor?: string | null;
}

class DoneDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) photos?: string[];
}

class SkipDto {
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}

class IssueDto {
  @IsString() @MinLength(1) @MaxLength(60) type: string;
  @IsString() @MinLength(3) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(2000) details?: string;
  @IsOptional() @IsIn(['low', 'normal', 'high']) priority?: string;
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) photos?: string[];
}

class IssueUpdateDto {
  @IsOptional() @IsIn(['OPEN', 'RESOLVED']) status?: string;
  @IsOptional() @IsString() @MaxLength(2000) resolution?: string;
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
}

class FileDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsString() @MaxLength(200) key: string;
}

class NoteDto {
  @IsString() @MinLength(1) @MaxLength(1000) text: string;
}

class ListQuery {
  @IsOptional() @IsIn(['active', 'on_hold', 'completed', 'cancelled', 'delayed', 'all']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsUUID() regionId?: string;
  @IsOptional() @IsUUID() managerId?: string;
  @IsOptional() @IsString() @MaxLength(40) step?: string; // projects waiting at this step key
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) size?: number;
}

const STATUS: Record<string, Prisma.ProjectWhereInput> = {
  active: { status: 'ACTIVE' }, on_hold: { status: 'ON_HOLD' }, completed: { status: 'COMPLETED' }, cancelled: { status: 'CANCELLED' }, all: {},
};
const person = { select: { id: true, name: true } } as const;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

class AnswersDto {
  @IsObject() answers: Record<string, unknown>;
}

@RequireModule('operations')
@Controller('ops')
export class ProjectsController {
  constructor(private prisma: PrismaService) {}

  /** Lists for the forms: templates, people (with roles), regions, issue types. */
  @Get('meta')
  meta(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureOpsDefaults(tx, auth.companyId);
      const [templates, users, regions] = await Promise.all([
        tx.workflowTemplate.findMany({ where: { active: true }, select: { id: true, name: true, isDefault: true, steps: true }, orderBy: { name: 'asc' } }),
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, roles: { select: { role: { select: { name: true } } } } }, orderBy: { name: 'asc' } }),
        tx.region.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      ]);
      // Step names across templates, for the pipeline's "waiting at" filter.
      const steps = new Map<string, string>();
      for (const t of templates) for (const s of t.steps as unknown as { key: string; name: string }[]) if (!steps.has(s.key)) steps.set(s.key, s.name);
      return {
        templates: templates.map(({ steps: _s, ...t }) => t),
        users: users.map((u) => ({ id: u.id, name: u.name, roles: u.roles.map((r) => r.role.name) })),
        regions,
        steps: [...steps].map(([key, name]) => ({ key, name })),
        issueTypes: ISSUE_TYPES,
      };
    });
  }

  @Get('projects')
  list(@Auth() auth: AuthContext, @Query() q: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t0 = today(auth.timezone);
      const delayed: Prisma.ProjectWhereInput = { status: 'ACTIVE', steps: { some: { status: 'PENDING', dueDate: { lt: t0 } } } };
      const search = q.q?.trim();
      const base: Prisma.ProjectWhereInput = {
        AND: [
          projectScope(auth),
          q.regionId ? { regionId: q.regionId } : {},
          q.managerId ? { managerId: q.managerId } : {},
          search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { code: { contains: search, mode: 'insensitive' } }, { phone: { contains: search } }, { city: { contains: search, mode: 'insensitive' } }] } : {},
        ],
      };
      const where: Prisma.ProjectWhereInput = { AND: [base, q.status === 'delayed' ? delayed : STATUS[q.status ?? 'active']] };
      const size = q.size ?? 50;
      const page = q.page ?? 1;
      const all = await tx.project.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { manager: person, region: { select: { id: true, name: true } }, steps: { select: { key: true, name: true, track: true, status: true, dependsOn: true, dueDate: true, sort: true } } },
      });
      // "Waiting at" a step: that step is pending and not locked.
      const shaped = all.map((p) => {
        const steps = p.steps.sort((a, b) => a.sort - b.sort);
        const open = steps.filter((s) => s.status === 'PENDING' && !isLocked(s, steps));
        const current = Object.fromEntries((['work', 'docs'] as const).map((tr) => [tr, open.find((s) => s.track === tr)?.name ?? null]));
        const { steps: _s, ...rest } = p;
        return {
          ...rest,
          progress: { done: steps.filter((s) => s.status !== 'PENDING').length, total: steps.length },
          current,
          openKeys: open.map((s) => s.key),
          late: steps.filter((s) => s.status === 'PENDING' && s.dueDate && s.dueDate < t0).length,
        };
      });
      const filtered = q.step ? shaped.filter((p) => p.openKeys.includes(q.step!)) : shaped;
      const ids = filtered.slice((page - 1) * size, page * size).map((p) => p.id);
      const paid = await tx.customerPayment.groupBy({ by: ['projectId', 'refund'], where: { projectId: { in: ids }, status: 'CONFIRMED' }, _sum: { amount: true } });
      const paidOf = (id: string) => paid.filter((x) => x.projectId === id).reduce((a, x) => a + (x.refund ? -1 : 1) * (x._sum.amount?.toNumber() ?? 0), 0);
      const counts = Object.fromEntries(
        await Promise.all(
          Object.entries({ ...STATUS, delayed }).map(async ([k, w]) => [k, await tx.project.count({ where: { AND: [base, w] } })] as const),
        ),
      );
      return plain({
        items: filtered.slice((page - 1) * size, page * size).map(({ openKeys: _o, ...p }) => ({ ...p, paid: paidOf(p.id) })),
        total: filtered.length, page, pageSize: size, counts,
      });
    });
  }

  @Get('projects/:id')
  one(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.project.findFirst({
        where: { AND: [projectScope(auth), { id }] },
        include: {
          manager: person, region: { select: { id: true, name: true } }, template: { select: { id: true, name: true } },
          lead: { select: { id: true, code: true, name: true } },
          steps: { orderBy: { sort: 'asc' }, include: { owner: person, doneBy: person, forms: { select: { id: true, complete: true } } } },
          issues: { orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], include: { raisedBy: person, assignedTo: person } },
          files: { orderBy: { createdAt: 'desc' }, include: { uploadedBy: person } },
          events: { orderBy: { createdAt: 'desc' }, take: 100, include: { user: person } },
          payments: { orderBy: { receivedOn: 'desc' }, include: { loggedBy: person, decidedBy: person } },
        },
      });
      if (!p) throw new NotFoundException('Project not found');
      const t0 = today(auth.timezone);
      const value = p.value.toNumber();
      const paid = await paidTotal(tx, id);
      const plan = p.paymentPlan as unknown as PaymentStage[];
      let cumulative = 0;
      const stages = plan.map((s) => {
        cumulative += s.pct;
        const amount = Math.round((value * s.pct) / 100);
        const dueBy = Math.round((value * cumulative) / 100);
        return { ...s, amount, dueBy, paid: paid + 1 >= dueBy };
      });
      const manage = auth.permissions.has('projects.manage');
      const qc = await tx.formTemplate.findMany({ where: { appliesTo: 'QC', active: true }, select: { typeKeys: true, required: true } });
      return plain({
        ...p,
        aadhaarNumber: p.aadhaarNumber && !manage ? 'XXXX XXXX ' + p.aadhaarNumber.slice(-4) : p.aadhaarNumber,
        steps: p.steps.map(({ forms, ...s }) => {
          const locked = isLocked(s, p.steps);
          const lists = qc.filter((t) => t.typeKeys.includes(s.key));
          return {
            ...s, locked,
            // QC checklists for this step: how many there are, how many are filled, and whether one must be done first
            checklists: { total: lists.length, filled: forms.filter((x) => x.complete).length, required: lists.some((t) => t.required), started: forms.length }, late: s.status === 'PENDING' && !!s.dueDate && s.dueDate < t0,
            waitingOn: locked ? s.dependsOn.map((k) => p.steps.find((x) => x.key === k)).filter((x) => x && x.status === 'PENDING').map((x) => x!.name) : [],
            canDo: p.status === 'ACTIVE' && s.status === 'PENDING' && !locked && (manage || s.ownerId === auth.id) && !(s.paymentKey && p.value.toNumber() > 0),
          };
        }),
        finance: {
          value, paid, balance: Math.round((value - paid) * 100) / 100, stages,
          pendingConfirm: p.payments.filter((x) => x.status === 'PENDING').reduce((a, x) => a + (x.refund ? -1 : 1) * x.amount.toNumber(), 0),
        },
        can: { manage, logPayment: auth.permissions.has('payments.log'), confirmPayment: auth.permissions.has('payments.confirm'), lock: auth.permissions.has('payments.confirm') },
      });
    });
  }

  /** Data to start a project from a won lead: its details and the accepted quote. */
  @Get('projects-from-lead/:leadId')
  @RequirePermissions('projects.manage')
  fromLead(@Auth() auth: AuthContext, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id: leadId }] }, include: { project: { select: { id: true, code: true } } } });
      if (!lead) throw new NotFoundException('Lead not found');
      const quote = await tx.quote.findFirst({ where: { leadId, status: 'ACCEPTED' }, orderBy: { decidedAt: 'desc' }, include: { items: { include: { product: { select: { systemType: true } } } } } });
      return plain({
        existing: lead.project,
        draft: {
          leadId, name: lead.name, phone: lead.phone, email: lead.email, address: lead.address, city: lead.city, pincode: lead.pincode, regionId: lead.regionId,
          segment: lead.segment, capacityKw: quote?.capacityKw ?? lead.wonKw, value: quote?.total ?? lead.estimatedValue ?? 0,
          systemType: quote?.items.find((i) => i.product?.systemType)?.product?.systemType ?? null,
        },
      });
    });
  }

  @Post('projects')
  @RequirePermissions('projects.manage')
  create(@Auth() auth: AuthContext, @Body() dto: ProjectDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      let extra: Partial<Parameters<typeof createProject>[2]> = {};
      if (dto.leadId) {
        const lead = await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id: dto.leadId }] }, include: { project: true } });
        if (!lead) throw new BadRequestException('Lead not found');
        if (lead.project) throw new BadRequestException(`This lead already has project ${lead.project.code}`);
        const quote = await tx.quote.findFirst({ where: { leadId: lead.id, status: 'ACCEPTED' }, orderBy: { decidedAt: 'desc' } });
        extra = { quoteId: quote?.id ?? null, siteLat: lead.siteLat, siteLng: lead.siteLng, locationLink: lead.locationLink, state: lead.state, district: lead.district, roofType: lead.roofType, consumerNumber: lead.consumerNumber };
      }
      if (dto.managerId) await this.checkUser(tx, dto.managerId);
      const p = await createProject(tx, { companyId: auth.companyId, actorId: auth.id, tz: auth.timezone }, { ...dto, ...extra });
      return plain(p);
    });
  }

  @Patch('projects/:id')
  @RequirePermissions('projects.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProjectDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (dto.managerId) await this.checkUser(tx, dto.managerId);
      if (p.financialLock && dto.value !== undefined && dto.value !== p.value.toNumber()) {
        throw new BadRequestException('Accounts have locked the money on this project. Ask them to unlock it before changing the contract value.');
      }
      const { targetDate, loanDisbursedOn, ...rest } = dto;
      const asDay = (d: string | null) => (d ? new Date(d + 'T00:00:00Z') : null);
      const updated = await tx.project.update({
        where: { id },
        data: {
          ...rest, ...(targetDate !== undefined && { targetDate: asDay(targetDate) }),
          ...(loanDisbursedOn !== undefined && { loanDisbursedOn: asDay(loanDisbursedOn) }),
          ...(dto.financing === 'cash' && { loanBank: null, loanAmount: null, loanStatus: null, loanDisbursedOn: null }),
        },
      });
      if (dto.managerId !== undefined && dto.managerId !== p.managerId) {
        const who = dto.managerId ? (await tx.user.findUnique({ where: { id: dto.managerId } }))?.name : null;
        await event(tx, auth.companyId, id, auth.id, who ? `Project manager set to ${who}` : 'Project manager removed');
        await notify(tx, auth.companyId, auth.id, [dto.managerId], { kind: 'project_assigned', title: `You manage project ${p.code}`, body: p.name, link: `/ops/projects/${id}` });
      }
      if (dto.value !== undefined && dto.value !== p.value.toNumber()) {
        await event(tx, auth.companyId, id, auth.id, `Contract value changed from ₹${p.value.toNumber().toLocaleString('en-IN')} to ₹${dto.value.toLocaleString('en-IN')}`);
      }
      return plain(updated);
    });
  }

  /** Accounts freeze (or unfreeze) the contract value once the money is agreed. */
  @Post('projects/:id/financial-lock')
  @RequirePermissions('payments.confirm')
  lock(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LockDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.financialLock === dto.locked) return { ok: true };
      if (!dto.locked && !dto.reason?.trim()) throw new BadRequestException('Say why the money is being unlocked');
      await tx.project.update({ where: { id }, data: { financialLock: dto.locked, financialLockedAt: dto.locked ? new Date() : null } });
      await event(tx, auth.companyId, id, auth.id, dto.locked ? 'Money locked by accounts' : `Money unlocked: ${dto.reason!.trim()}`);
      return { ok: true };
    });
  }

  @Post('projects/:id/status')
  @RequirePermissions('projects.manage')
  status(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const reason = dto.reason?.trim() || null;
      if (dto.action === 'hold') {
        if (p.status !== 'ACTIVE') throw new BadRequestException('Only an active project can be put on hold');
        if (!reason) throw new BadRequestException('Say why the project is on hold');
        await tx.project.update({ where: { id }, data: { status: 'ON_HOLD', holdReason: reason } });
        await event(tx, auth.companyId, id, auth.id, `Put on hold: ${reason}`);
      } else if (dto.action === 'resume') {
        if (p.status !== 'ON_HOLD') throw new BadRequestException('The project is not on hold');
        await tx.project.update({ where: { id }, data: { status: 'ACTIVE', holdReason: null } });
        await event(tx, auth.companyId, id, auth.id, 'Resumed');
        await syncTriggers(tx, auth.companyId, id, auth.id);
      } else {
        if (p.status === 'CANCELLED' || p.status === 'COMPLETED') throw new BadRequestException('This project is already closed');
        if (!reason) throw new BadRequestException('Say why the project is cancelled');
        if (await tx.dispatch.count({ where: { projectId: id, status: 'IN_TRANSIT' } })) throw new BadRequestException('Material is on the way to this site. Mark the dispatch delivered first, then send the material back.');
        await tx.project.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: reason } });
        await tx.dispatch.updateMany({ where: { projectId: id, status: { in: ['PACKING', 'READY'] } }, data: { status: 'CANCELLED' } });
        await releaseProject(tx, auth.companyId, id, auth.id, 'Project cancelled');
        await cancelPlannedAmcs(tx, id);
        await event(tx, auth.companyId, id, auth.id, `Cancelled: ${reason}`);
      }
      await notify(tx, auth.companyId, auth.id, [p.managerId], { kind: 'project_status', title: `Project ${p.code} ${dto.action === 'hold' ? 'put on hold' : dto.action === 'resume' ? 'resumed' : 'cancelled'}`, body: reason, link: `/ops/projects/${id}` });
      return { ok: true };
    });
  }

  /** Give a step to someone, change its due date, or plan the day someone goes. */
  @Patch('projects/:id/steps/:stepId')
  @RequirePermissions('projects.manage')
  step(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: StepDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const s = await tx.projectStep.findFirst({ where: { id: stepId, projectId: id } });
      if (!s) throw new NotFoundException('Step not found');
      if (dto.ownerId) await this.checkUser(tx, dto.ownerId);
      const d = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(v + 'T00:00:00Z') : null);
      const updated = await tx.projectStep.update({ where: { id: stepId }, data: { ownerId: dto.ownerId, dueDate: d(dto.dueDate), plannedFor: d(dto.plannedFor) } });
      const changes: string[] = [];
      if (dto.ownerId !== undefined && dto.ownerId !== s.ownerId) {
        const who = dto.ownerId ? (await tx.user.findUnique({ where: { id: dto.ownerId } }))?.name : 'nobody';
        changes.push(`given to ${who}`);
        await notify(tx, auth.companyId, auth.id, [dto.ownerId], { kind: 'step_assigned', title: `${s.name} · ${p.code}`, body: `${p.name}${p.city ? `, ${p.city}` : ''}`, link: `/ops/projects/${id}` });
      }
      if (dto.dueDate !== undefined && dto.dueDate !== day(s.dueDate)) changes.push(`due ${dto.dueDate ?? 'date removed'}`);
      if (dto.plannedFor !== undefined && dto.plannedFor !== day(s.plannedFor)) {
        changes.push(dto.plannedFor ? `planned for ${dto.plannedFor}` : 'unplanned');
        if (dto.plannedFor && updated.ownerId && dto.ownerId === undefined) {
          await notify(tx, auth.companyId, auth.id, [updated.ownerId], { kind: 'step_planned', title: `${s.name} on ${dto.plannedFor}`, body: `${p.code} · ${p.name}`, link: '/my-day' });
        }
      }
      if (changes.length) await event(tx, auth.companyId, id, auth.id, `${s.name}: ${changes.join(', ')}`);
      return plain(updated);
    });
  }

  @Post('projects/:id/steps/:stepId/done')
  done(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DoneDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id, true);
      const steps = await tx.projectStep.findMany({ where: { projectId: id } });
      const s = steps.find((x) => x.id === stepId);
      if (!s) throw new NotFoundException('Step not found');
      if (s.ownerId !== auth.id && !auth.permissions.has('projects.manage')) throw new ForbiddenException('Only the person this step is given to, or a project manager, can mark it done');
      for (const k of dto.photos ?? []) if (!ownsKey(auth.companyId, k)) throw new BadRequestException('Unknown photo');
      await completeStep(tx, auth, p, steps, s, dto.note, dto.photos);
      await syncTriggers(tx, auth.companyId, id, auth.id);
      return { ok: true };
    });
  }

  /** QC checklists for one step, and what has been filled. */
  @Get('projects/:id/steps/:stepId/forms')
  stepForms(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id, true);
      const s = await tx.projectStep.findFirst({ where: { id: stepId, projectId: id } });
      if (!s) throw new NotFoundException('Step not found');
      return { ...(await formsFor(tx, { stepId }, 'QC', s.key)), canFill: this.mayFill(auth, p, s) };
    });
  }

  @Post('projects/:id/steps/:stepId/forms/:templateId')
  fillStepForm(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Param('templateId', ParseUUIDPipe) templateId: string, @Body() dto: AnswersDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id, true);
      const s = await tx.projectStep.findFirst({ where: { id: stepId, projectId: id } });
      if (!s) throw new NotFoundException('Step not found');
      if (!this.mayFill(auth, p, s)) throw new ForbiddenException('You cannot fill in this checklist');
      return saveResponse(tx, auth.companyId, auth.id, templateId, { stepId, projectId: id, leadId: p.leadId }, 'QC', s.key, dto.answers);
    });
  }

  /** The person the step is given to while it is open; a project manager any time the project isn't cancelled. */
  private mayFill(auth: AuthContext, p: { status: string }, s: { ownerId: string | null; status: string }) {
    if (p.status === 'CANCELLED') return false;
    if (auth.permissions.has('projects.manage')) return true;
    return p.status === 'ACTIVE' && s.ownerId === auth.id && s.status === 'PENDING';
  }

  @Post('projects/:id/steps/:stepId/undo')
  @RequirePermissions('projects.manage')
  undo(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.status === 'CANCELLED') throw new BadRequestException('The project is cancelled');
      const steps = await tx.projectStep.findMany({ where: { projectId: id } });
      const s = steps.find((x) => x.id === stepId);
      if (!s) throw new NotFoundException('Step not found');
      if (s.status === 'PENDING') throw new BadRequestException('This step is not done');
      const later = steps.filter((x) => x.status !== 'PENDING' && x.dependsOn.includes(s.key));
      if (later.length) throw new BadRequestException(`Undo these first: ${later.map((x) => x.name).join(', ')}`);
      await tx.projectStep.update({ where: { id: stepId }, data: { status: 'PENDING', doneAt: null, doneById: null, note: null, photos: [] } });
      await event(tx, auth.companyId, id, auth.id, `${s.name}: reopened`);
      await settleStatus(tx, auth.companyId, id, auth.id);
      return { ok: true };
    });
  }

  @Post('projects/:id/steps/:stepId/skip')
  @RequirePermissions('projects.manage')
  skip(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: SkipDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.status !== 'ACTIVE') throw new BadRequestException('The project is not active');
      const s = await tx.projectStep.findFirst({ where: { id: stepId, projectId: id } });
      if (!s) throw new NotFoundException('Step not found');
      if (s.status !== 'PENDING') throw new BadRequestException('This step is already done');
      await tx.projectStep.update({ where: { id: stepId }, data: { status: 'SKIPPED', doneAt: new Date(), doneById: auth.id, note: dto.reason.trim() } });
      await event(tx, auth.companyId, id, auth.id, `${s.name}: skipped · ${dto.reason.trim()}`);
      await syncTriggers(tx, auth.companyId, id, auth.id);
      return { ok: true };
    });
  }

  @Post('projects/:id/issues')
  addIssue(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IssueDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id, true);
      if (dto.assignedToId) await this.checkUser(tx, dto.assignedToId);
      for (const k of dto.photos ?? []) if (!ownsKey(auth.companyId, k)) throw new BadRequestException('Unknown photo');
      const assignedToId = dto.assignedToId ?? p.managerId;
      const issue = await tx.projectIssue.create({
        data: { companyId: auth.companyId, projectId: id, type: dto.type.trim(), title: dto.title.trim(), details: dto.details?.trim() || null, priority: dto.priority ?? 'normal', raisedById: auth.id, assignedToId, photos: dto.photos ?? [] },
      });
      await event(tx, auth.companyId, id, auth.id, `Issue raised: ${issue.title}`);
      await notify(tx, auth.companyId, auth.id, [assignedToId], { kind: 'issue', title: `Issue on ${p.code}: ${issue.title}`, body: `${issue.type} · from ${auth.name}`, link: `/ops/projects/${id}?tab=issues` });
      return issue;
    });
  }

  @Patch('projects/:id/issues/:issueId')
  updateIssue(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('issueId', ParseUUIDPipe) issueId: string, @Body() dto: IssueUpdateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id, true);
      const issue = await tx.projectIssue.findFirst({ where: { id: issueId, projectId: id } });
      if (!issue) throw new NotFoundException('Issue not found');
      if (!auth.permissions.has('projects.manage') && issue.assignedToId !== auth.id && issue.raisedById !== auth.id) throw new ForbiddenException('Not your issue');
      if (dto.assignedToId) await this.checkUser(tx, dto.assignedToId);
      const resolving = dto.status === 'RESOLVED' && issue.status !== 'RESOLVED';
      const updated = await tx.projectIssue.update({
        where: { id: issueId },
        data: {
          assignedToId: dto.assignedToId,
          ...(dto.status && { status: dto.status, resolvedAt: dto.status === 'RESOLVED' ? new Date() : null, resolution: dto.status === 'RESOLVED' ? dto.resolution?.trim() || null : null }),
        },
      });
      if (resolving) {
        await event(tx, auth.companyId, id, auth.id, `Issue resolved: ${issue.title}${dto.resolution?.trim() ? ` · ${dto.resolution.trim()}` : ''}`);
        await notify(tx, auth.companyId, auth.id, [issue.raisedById], { kind: 'issue', title: `Resolved: ${issue.title}`, body: p.code, link: `/ops/projects/${id}?tab=issues` });
      } else if (dto.status === 'OPEN' && issue.status === 'RESOLVED') await event(tx, auth.companyId, id, auth.id, `Issue reopened: ${issue.title}`);
      if (dto.assignedToId && dto.assignedToId !== issue.assignedToId) {
        await notify(tx, auth.companyId, auth.id, [dto.assignedToId], { kind: 'issue', title: `Issue on ${p.code}: ${issue.title}`, body: issue.type, link: `/ops/projects/${id}?tab=issues` });
      }
      return updated;
    });
  }

  @Post('projects/:id/files')
  addFile(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FileDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.find(tx, auth, id, true);
      if (!ownsKey(auth.companyId, dto.key) || !dto.key.includes('/project/')) throw new BadRequestException('Unknown file');
      const f = await tx.projectDocument.create({ data: { companyId: auth.companyId, projectId: id, name: dto.name.trim(), key: dto.key, uploadedById: auth.id } });
      await event(tx, auth.companyId, id, auth.id, `Document added: ${f.name}`);
      return f;
    });
  }

  @Delete('projects/:id/files/:fileId')
  removeFile(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.find(tx, auth, id, true);
      const f = await tx.projectDocument.findFirst({ where: { id: fileId, projectId: id } });
      if (!f) throw new NotFoundException('Document not found');
      if (f.uploadedById !== auth.id && !auth.permissions.has('projects.manage')) throw new ForbiddenException('Only who added it, or a project manager, can remove it');
      await tx.projectDocument.delete({ where: { id: fileId } });
      await event(tx, auth.companyId, id, auth.id, `Document removed: ${f.name}`);
      return { ok: true };
    });
  }

  @Post('projects/:id/notes')
  note(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.find(tx, auth, id, true);
      return event(tx, auth.companyId, id, auth.id, dto.text.trim());
    });
  }

  /** For My day: project steps given to me that are still to do. */
  @Get('my-jobs')
  myJobs(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t0 = today(auth.timezone);
      const steps = await tx.projectStep.findMany({
        where: { ownerId: auth.id, status: 'PENDING', project: { status: 'ACTIVE' } },
        include: { project: { select: { id: true, code: true, name: true, phone: true, address: true, city: true, siteLat: true, siteLng: true, locationLink: true, steps: { select: { key: true, status: true, name: true } } } } },
        orderBy: [{ plannedFor: { sort: 'asc', nulls: 'last' } }, { dueDate: { sort: 'asc', nulls: 'last' } }],
        take: 200,
      });
      const items = steps.map(({ project: { steps: all, ...project }, ...s }) => ({
        ...s, project, locked: isLocked(s, all),
        waitingOn: s.dependsOn.map((k) => all.find((x) => x.key === k)).filter((x) => x?.status === 'PENDING').map((x) => x!.name),
        late: !!s.dueDate && s.dueDate < t0,
        bucket: s.plannedFor && s.plannedFor.getTime() === t0.getTime() ? 'today' : (s.plannedFor && s.plannedFor < t0) || (s.dueDate && s.dueDate < t0) ? 'overdue' : 'later',
      }));
      return plain({ items, today: items.filter((i) => i.bucket === 'today').length, overdue: items.filter((i) => i.bucket === 'overdue').length });
    });
  }

  private async find(tx: Tx, auth: AuthContext, id: string, anyAccess = false) {
    const p = await tx.project.findFirst({ where: { AND: [anyAccess ? projectScope(auth) : {}, { id }] } });
    if (!p) throw new NotFoundException('Project not found');
    return p;
  }

  private async checkUser(tx: Tx, id: string) {
    if (!(await tx.user.findFirst({ where: { id, status: 'ACTIVE' } }))) throw new BadRequestException('That person is not an active user');
  }
}
