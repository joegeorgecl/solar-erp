import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma, WorkOrder } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { notify } from '../common/notify';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { event, projectScope } from './workflow';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
export const WO_STATUSES = ['DRAFT', 'ISSUED', 'IN_PROGRESS', 'DONE', 'CANCELLED'] as const;
const ACTIONS = ['issue', 'start', 'done', 'cancel', 'reopen'] as const;

class WorkOrderDto {
  @IsUUID() projectId: string;
  @IsString() @MinLength(3) @MaxLength(120) title: string;
  @IsOptional() @nullable() @IsString() @MaxLength(4000) scope?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) stepKeys?: string[];
  @IsIn(['staff', 'contractor']) assigneeType: 'staff' | 'contractor';
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(120) contractorName?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9+\- ]{6,20}$/, { message: 'Enter a valid phone number' }) contractorPhone?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e10) amount?: number | null;
  @IsOptional() @nullable() @IsDateString() startDate?: string | null;
  @IsOptional() @nullable() @IsDateString() dueDate?: string | null;
}

class WorkOrderEditDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120) title?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(4000) scope?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) stepKeys?: string[];
  @IsOptional() @IsIn(['staff', 'contractor']) assigneeType?: 'staff' | 'contractor';
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(120) contractorName?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9+\- ]{6,20}$/, { message: 'Enter a valid phone number' }) contractorPhone?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e10) amount?: number | null;
  @IsOptional() @nullable() @IsDateString() startDate?: string | null;
  @IsOptional() @nullable() @IsDateString() dueDate?: string | null;
}

class StatusDto {
  @IsIn(ACTIONS) action: (typeof ACTIONS)[number];
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

class ListQuery {
  @IsOptional() @IsIn([...WO_STATUSES, 'open', 'mine']) status?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

const person = { select: { id: true, name: true } };
const day = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(v.slice(0, 10) + 'T00:00:00Z') : null);
const who = (w: Pick<WorkOrder, 'assigneeType' | 'contractorName'> & { assignedTo?: { name: string } | null }) =>
  w.assigneeType === 'contractor' ? w.contractorName ?? 'the contractor' : w.assignedTo?.name ?? 'nobody yet';

/**
 * Work orders: a piece of a project's work (usually the installation) given to a staff crew or an outside contractor,
 * with the scope, the steps it covers, the agreed amount and dates. Printed and handed over.
 */
@RequireModule('operations')
@Controller('ops')
export class WorkOrdersController {
  constructor(private prisma: PrismaService) {}

  @Get('work-orders')
  list(@Auth() auth: AuthContext, @Query() f: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const q = f.q?.trim();
      const where: Prisma.WorkOrderWhereInput = {
        AND: [
          this.scope(auth),
          f.status === 'open' ? { status: { in: ['DRAFT', 'ISSUED', 'IN_PROGRESS'] } } : f.status === 'mine' ? { assignedToId: auth.id, status: { in: ['ISSUED', 'IN_PROGRESS'] } } : f.status ? { status: f.status } : {},
          q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { title: { contains: q, mode: 'insensitive' } }, { contractorName: { contains: q, mode: 'insensitive' } }, { project: { name: { contains: q, mode: 'insensitive' } } }, { project: { code: { contains: q, mode: 'insensitive' } } }] } : {},
        ],
      };
      const rows = await tx.workOrder.findMany({
        where, orderBy: [{ createdAt: 'desc' }], take: 200,
        include: { project: { select: { id: true, code: true, name: true, city: true } }, assignedTo: person },
      });
      return plain(rows);
    });
  }

  /** Names of contractors used before, to pick from. */
  @Get('work-orders/contractors')
  contractors(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.workOrder.findMany({ where: { assigneeType: 'contractor', contractorName: { not: null } }, select: { contractorName: true, contractorPhone: true }, orderBy: { createdAt: 'desc' }, take: 300 });
      const seen = new Map<string, string | null>();
      for (const r of rows) if (!seen.has(r.contractorName!)) seen.set(r.contractorName!, r.contractorPhone);
      return [...seen].map(([name, phone]) => ({ name, phone }));
    });
  }

  @Get('projects/:id/work-orders')
  forProject(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.project.count({ where: { AND: [projectScope(auth), { id }] } }))) throw new NotFoundException('Project not found');
      return plain(await tx.workOrder.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, include: { assignedTo: person } }));
    });
  }

  /** One work order with what the print needs: the site, the steps it covers and the company's letterhead. */
  @Get('work-orders/:id')
  one(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const w = await this.load(tx, auth, id, {
        project: {
          select: {
            id: true, code: true, name: true, phone: true, address: true, city: true, pincode: true, siteLat: true, siteLng: true, locationLink: true, capacityKw: true, systemType: true,
            manager: person, steps: { select: { key: true, name: true, status: true }, orderBy: { sort: 'asc' } },
          },
        },
        assignedTo: { select: { id: true, name: true, phone: true } }, createdBy: person,
      });
      const company = await tx.company.findUnique({ where: { id: auth.companyId }, select: { name: true, address: true, phone: true, email: true, gstin: true } });
      const { steps, ...project } = (w as any).project;
      return plain({
        ...w, project, company,
        steps: (w.stepKeys as string[]).map((k) => steps.find((s: { key: string }) => s.key === k)).filter(Boolean),
        can: this.rights(auth, w),
      });
    });
  }

  @Post('work-orders')
  @RequirePermissions('projects.manage')
  create(@Auth() auth: AuthContext, @Body() dto: WorkOrderDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.project.findUnique({ where: { id: dto.projectId }, include: { steps: { select: { key: true } } } });
      if (!p) throw new BadRequestException('Unknown project');
      if (p.status === 'CANCELLED' || p.status === 'COMPLETED') throw new BadRequestException('The project is closed');
      const data = await this.clean(tx, dto, p.steps.map((s) => s.key));
      const code = await nextCode(tx, auth.companyId, 'work_order', auth.timezone);
      const w = await tx.workOrder.create({ data: { ...data, companyId: auth.companyId, code, projectId: p.id, title: dto.title.trim(), createdById: auth.id } as Prisma.WorkOrderUncheckedCreateInput });
      await event(tx, auth.companyId, p.id, auth.id, `Work order ${code} drafted: ${w.title}`);
      return plain(w);
    });
  }

  @Patch('work-orders/:id')
  @RequirePermissions('projects.manage')
  edit(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WorkOrderEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const w = await this.load(tx, auth, id);
      if (w.status === 'DONE' || w.status === 'CANCELLED') throw new BadRequestException('This work order is closed');
      const steps = await tx.projectStep.findMany({ where: { projectId: w.projectId }, select: { key: true } });
      // Only the fields sent change; the DTO object also carries the ones not sent, as undefined.
      const sent = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
      const merged = { ...w, amount: w.amount?.toNumber() ?? null, startDate: w.startDate?.toISOString() ?? null, dueDate: w.dueDate?.toISOString() ?? null, ...sent };
      const data = await this.clean(tx, merged as WorkOrderDto, steps.map((s) => s.key));
      const updated = await tx.workOrder.update({ where: { id }, data: { ...data, ...(dto.title && { title: dto.title.trim() }) } });
      if (updated.status !== 'DRAFT' && updated.assignedToId && updated.assignedToId !== w.assignedToId) {
        await this.tell(tx, auth, updated, 'Work order given to you');
      }
      await event(tx, auth.companyId, w.projectId, auth.id, `Work order ${w.code} changed`);
      return plain(updated);
    });
  }

  @Post('work-orders/:id/status')
  status(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const w = await this.load(tx, auth, id, { assignedTo: person });
      if (!this.rights(auth, w)[dto.action]) throw new ForbiddenException(`This work order cannot be ${{ issue: 'issued', start: 'started', done: 'completed', cancel: 'cancelled', reopen: 'reopened' }[dto.action]} now`);
      const note = dto.note?.trim() || null;
      const now = new Date();
      let data: Prisma.WorkOrderUpdateInput;
      let text: string;
      switch (dto.action) {
        case 'issue':
          if (w.assigneeType === 'staff' && !w.assignedToId) throw new BadRequestException('Pick who does the work first');
          if (w.assigneeType === 'contractor' && !w.contractorName) throw new BadRequestException('Enter the contractor first');
          data = { status: 'ISSUED', issuedAt: now };
          text = `issued to ${who(w as any)}`;
          break;
        case 'start':
          data = { status: 'IN_PROGRESS' };
          text = 'work started';
          break;
        case 'done':
          data = { status: 'DONE', completedAt: now, completionNote: note };
          text = `completed${note ? ` · ${note}` : ''}`;
          break;
        case 'cancel':
          if (!note) throw new BadRequestException('Say why it is cancelled');
          data = { status: 'CANCELLED', cancelReason: note };
          text = `cancelled · ${note}`;
          break;
        case 'reopen':
          data = { status: 'IN_PROGRESS', completedAt: null, completionNote: null };
          text = 'reopened';
          break;
      }
      const updated = await tx.workOrder.update({ where: { id }, data });
      await event(tx, auth.companyId, w.projectId, auth.id, `Work order ${w.code} ${text}`);
      if (dto.action === 'issue') await this.tell(tx, auth, updated, 'New work order for you');
      if (dto.action === 'done' && w.createdById && w.createdById !== auth.id) {
        await notify(tx, auth.companyId, auth.id, [w.createdById], { kind: 'work_order_done', title: `${w.code} completed`, body: w.title, link: `/ops/work-orders/${id}` });
      }
      return plain(updated);
    });
  }

  private async tell(tx: Tx, auth: AuthContext, w: WorkOrder, title: string) {
    if (w.assigneeType !== 'staff' || !w.assignedToId) return;
    await notify(tx, auth.companyId, auth.id, [w.assignedToId], { kind: 'work_order', title: `${title}: ${w.code}`, body: w.title, link: `/ops/work-orders/${w.id}` });
  }

  /** Project managers see all; others see work orders given to them or on projects they can see. */
  private scope(auth: AuthContext): Prisma.WorkOrderWhereInput {
    if (auth.permissions.has('projects.view_all') || auth.permissions.has('projects.manage')) return {};
    return { OR: [{ assignedToId: auth.id }, { project: projectScope(auth) }] };
  }

  private async load<I extends Prisma.WorkOrderInclude>(tx: Tx, auth: AuthContext, id: string, include?: I) {
    const w = await tx.workOrder.findFirst({ where: { AND: [this.scope(auth), { id }] }, include });
    if (!w) throw new NotFoundException('Work order not found');
    return w as Prisma.WorkOrderGetPayload<{ include: I }>;
  }

  private rights(auth: AuthContext, w: WorkOrder) {
    const manage = auth.permissions.has('projects.manage');
    const mine = w.assigneeType === 'staff' && w.assignedToId === auth.id;
    return {
      edit: manage && (w.status === 'DRAFT' || w.status === 'ISSUED' || w.status === 'IN_PROGRESS'),
      issue: manage && w.status === 'DRAFT',
      start: (manage || mine) && w.status === 'ISSUED',
      done: (manage || mine) && (w.status === 'ISSUED' || w.status === 'IN_PROGRESS'),
      cancel: manage && w.status !== 'DONE' && w.status !== 'CANCELLED',
      reopen: manage && w.status === 'DONE',
    };
  }

  /** Checks who does the work and the steps it covers; returns the fields to store. */
  private async clean(tx: Tx, dto: WorkOrderDto, stepKeys: string[]) {
    const keys = [...new Set(dto.stepKeys ?? [])];
    if (keys.some((k) => !stepKeys.includes(k))) throw new BadRequestException('Unknown step on this project');
    if (dto.startDate && dto.dueDate && dto.dueDate.slice(0, 10) < dto.startDate.slice(0, 10)) throw new BadRequestException('The due date is before the start date');
    const staff = dto.assigneeType === 'staff';
    if (staff && dto.assignedToId && !(await tx.user.findFirst({ where: { id: dto.assignedToId, status: 'ACTIVE' } }))) throw new BadRequestException('That person is not an active user');
    if (!staff && !dto.contractorName?.trim()) throw new BadRequestException('Enter the contractor\'s name');
    return {
      scope: dto.scope?.trim() || null,
      stepKeys: keys,
      assigneeType: dto.assigneeType,
      assignedToId: staff ? dto.assignedToId ?? null : null,
      contractorName: staff ? null : dto.contractorName!.trim(),
      contractorPhone: staff ? null : dto.contractorPhone?.trim() || null,
      amount: dto.amount ?? null,
      startDate: day(dto.startDate) ?? null,
      dueDate: day(dto.dueDate) ?? null,
    };
  }
}
