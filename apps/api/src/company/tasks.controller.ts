import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext } from '../common/auth';
import { todayRange } from '../common/dates';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { notify } from '../common/notify';
import { leadScope } from '../sales/scope';
import { projectScope } from '../ops/workflow';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class TaskDto {
  @IsString() @MinLength(1) title: string;
  @IsOptional() @nullable() @IsString() description?: string | null;
  @IsOptional() @nullable() @IsDateString() dueAt?: string | null;
  @IsOptional() @IsUUID() assignedToId?: string;
  @IsOptional() @nullable() @IsUUID() leadId?: string | null;
  @IsOptional() @nullable() @IsUUID() projectId?: string | null;
}

class UpdateTaskDto {
  @IsOptional() @IsString() @MinLength(1) title?: string;
  @IsOptional() @nullable() @IsString() description?: string | null;
  @IsOptional() @nullable() @IsDateString() dueAt?: string | null;
  @IsOptional() @IsUUID() assignedToId?: string;
  @IsOptional() @IsIn(['OPEN', 'DONE']) status?: 'OPEN' | 'DONE';
  @IsOptional() @nullable() @IsUUID() projectId?: string | null;
}

class TaskQuery {
  @IsOptional() @IsIn(['mine', 'created']) view?: string;
  @IsOptional() @IsIn(['today', 'upcoming', 'overdue', 'done', 'open']) due?: string;
  @IsOptional() @IsUUID() projectId?: string; // every task on one project, whoever it is for
}

const include = {
  assignedTo: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  lead: { select: { id: true, code: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
} satisfies Prisma.TaskInclude;

/** Simple to-do list for everyone: tasks given to me, and tasks I gave to others. */
@Controller('tasks')
export class TasksController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: TaskQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const { start, end } = todayRange(auth.timezone);
      if (q.projectId) await this.checkProject(tx, auth, q.projectId);
      const who: Prisma.TaskWhereInput = q.projectId ? { projectId: q.projectId } : q.view === 'created' ? { createdById: auth.id } : { assignedToId: auth.id };
      const due: Prisma.TaskWhereInput =
        q.due === 'today' ? { status: 'OPEN', dueAt: { gte: start, lt: end } }
        : q.due === 'upcoming' ? { status: 'OPEN', OR: [{ dueAt: { gte: end } }, { dueAt: null }] }
        : q.due === 'overdue' ? { status: 'OPEN', dueAt: { lt: start } }
        : q.due === 'done' ? { status: 'DONE' }
        : q.due === 'open' ? { status: 'OPEN' }
        : {};
      const [items, counts] = await Promise.all([
        tx.task.findMany({ where: { AND: [who, due] }, include, orderBy: [{ status: 'asc' }, { dueAt: { sort: 'asc', nulls: 'last' } }], take: 300 }),
        Promise.all([
          tx.task.count({ where: { AND: [who, { status: 'OPEN', dueAt: { gte: start, lt: end } }] } }),
          tx.task.count({ where: { AND: [who, { status: 'OPEN', dueAt: { lt: start } }] } }),
        ]),
      ]);
      return { items, today: counts[0], overdue: counts[1] };
    });
  }

  @Post()
  create(@Auth() auth: AuthContext, @Body() dto: TaskDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const assignedToId = dto.assignedToId ?? auth.id;
      await this.checkAssignee(tx, auth, assignedToId);
      if (dto.leadId) await this.checkLead(tx, auth, dto.leadId);
      if (dto.projectId) await this.checkProject(tx, auth, dto.projectId);
      const task = await tx.task.create({
        data: { companyId: auth.companyId, title: dto.title.trim(), description: dto.description || null, dueAt: dto.dueAt ? new Date(dto.dueAt) : null, assignedToId, createdById: auth.id, leadId: dto.leadId ?? null, projectId: dto.projectId ?? null },
        include,
      });
      await notify(tx, auth.companyId, auth.id, [assignedToId], { kind: 'task_assigned', title: `New task: ${task.title}`, body: `From ${auth.name}${task.project ? ` · ${task.project.code} ${task.project.name}` : ''}`, link: '/tasks' });
      return task;
    });
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaskDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.task.findUnique({ where: { id } });
      if (!t || (t.assignedToId !== auth.id && t.createdById !== auth.id)) throw new NotFoundException('Task not found');
      if (dto.assignedToId && dto.assignedToId !== t.assignedToId) await this.checkAssignee(tx, auth, dto.assignedToId);
      if (dto.projectId && dto.projectId !== t.projectId) await this.checkProject(tx, auth, dto.projectId);
      return tx.task.update({
        where: { id },
        data: {
          title: dto.title?.trim(),
          description: dto.description === undefined ? undefined : dto.description || null,
          dueAt: dto.dueAt === undefined ? undefined : dto.dueAt ? new Date(dto.dueAt) : null,
          assignedToId: dto.assignedToId,
          status: dto.status,
          projectId: dto.projectId,
          completedAt: dto.status === 'DONE' ? new Date() : dto.status === 'OPEN' ? null : undefined,
        },
        include,
      });
    });
  }

  @Delete(':id')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.task.findUnique({ where: { id } });
      if (!t || t.createdById !== auth.id) throw new NotFoundException('Only the person who created a task can delete it');
      await tx.task.delete({ where: { id } });
      return { ok: true };
    });
  }

  private async checkAssignee(tx: Tx, auth: AuthContext, userId: string) {
    if (userId === auth.id) return;
    if (!auth.permissions.has('tasks.assign')) throw new ForbiddenException('You can only create tasks for yourself');
    const u = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
    if (!u || u.status !== 'ACTIVE') throw new BadRequestException('Pick an active user');
  }

  private async checkProject(tx: Tx, auth: AuthContext, projectId: string) {
    if (!auth.modules.includes('operations')) throw new ForbiddenException('Operations is not on your plan');
    const ok = await tx.project.count({ where: { AND: [projectScope(auth), { id: projectId }] } });
    if (!ok) throw new BadRequestException('Unknown project');
  }

  private async checkLead(tx: Tx, auth: AuthContext, leadId: string) {
    if (!auth.modules.includes('sales')) throw new ForbiddenException('Sales is not on your plan');
    const ok = await tx.lead.count({ where: { AND: [await leadScope(tx, auth), { id: leadId }] } });
    if (!ok) throw new BadRequestException('Unknown lead');
  }
}
