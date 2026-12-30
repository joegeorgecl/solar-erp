import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma, ServiceTicket, TicketPriority, TicketStatus } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { ownsKey } from '../common/files.controller';
import { notify, usersWithPermission } from '../common/notify';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { assertRequiredForms, formsFor, saveResponse } from '../forms/forms';
import { addDays, ensureServiceDefaults, OPEN_TICKET, raiseDueVisits, ticketEvent, todayUtc } from './amc';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (s: string) => new Date(s + 'T00:00:00Z');
const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const OPEN = [...OPEN_TICKET] as TicketStatus[];

class TicketDto {
  @IsUUID() projectId: string;
  @IsOptional() @IsBoolean() isComplaint?: boolean;
  @IsString() @MaxLength(60) typeKey: string;
  @IsOptional() @nullable() @IsString() @MaxLength(60) issueKey?: string | null;
  @IsOptional() @IsIn(PRIORITIES) priority?: TicketPriority;
  @IsOptional() @IsIn(['office', 'call']) source?: string;
  @IsString() @MinLength(3) @MaxLength(200) summary: string;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) details?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) callerName?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9+\- ]{6,20}$/, { message: 'Enter a valid phone number' }) callerPhone?: string | null;
  @IsOptional() @nullable() @Matches(DATE) dueDate?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) files?: string[];
}

class TicketEditDto {
  @IsOptional() @IsString() @MaxLength(60) typeKey?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(60) issueKey?: string | null;
  @IsOptional() @IsIn(PRIORITIES) priority?: TicketPriority;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(200) summary?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) details?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) callerName?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9+\- ]{6,20}$/, { message: 'Enter a valid phone number' }) callerPhone?: string | null;
  @IsOptional() @nullable() @Matches(DATE) dueDate?: string | null;
}

class AssignDto {
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
  @IsOptional() @nullable() @Matches(DATE) scheduledFor?: string | null;
}

class NoteDto {
  @IsString() @MinLength(3) @MaxLength(1000) note: string;
}

class AnswersDto {
  @IsObject() answers: Record<string, unknown>;
}

class CloseDto {
  @IsString() @MinLength(5) @MaxLength(2000) resolution: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) files?: string[];
}

class TicketQuery {
  @IsOptional() @IsIn(['open', 'unassigned', 'reschedule', 'overdue', 'closed', 'all', 'repeat']) view?: string;
  @IsOptional() @IsIn(['0', '1']) complaints?: string;
  @IsOptional() @IsString() @MaxLength(60) type?: string;
  @IsOptional() @IsIn(PRIORITIES) priority?: TicketPriority;
  @IsOptional() @IsString() @MaxLength(40) assignee?: string; // a user id, "me" or "none"
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}

/** Overdue: still open and past the visit date it was given, or its due date if it has none. */
const overdueWhere = (t0: Date): Prisma.ServiceTicketWhereInput => ({
  status: { in: OPEN },
  OR: [{ scheduledFor: { lt: t0 } }, { scheduledFor: null, dueDate: { lt: t0 } }],
});
const isOverdue = (t: Pick<ServiceTicket, 'status' | 'scheduledFor' | 'dueDate'>, t0: Date) =>
  OPEN.includes(t.status) && !!(t.scheduledFor ?? t.dueDate) && (t.scheduledFor ?? t.dueDate)! < t0;

/** Service tickets and complaints: raised → given to someone for a date → worked → closed with what was done. */
@RequireModule('amc')
@Controller('amc/tickets')
export class TicketsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('amc.view')
  list(@Auth() auth: AuthContext, @Query() f: TicketQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      const t0 = todayUtc(auth.timezone);
      const base: Prisma.ServiceTicketWhereInput = f.complaints === '1' ? { isComplaint: true } : {};
      const views: Record<string, Prisma.ServiceTicketWhereInput> = {
        open: { status: { in: OPEN } },
        unassigned: { status: { in: OPEN }, assignedToId: null },
        reschedule: { status: 'RESCHEDULE' },
        overdue: overdueWhere(t0),
        closed: { status: 'CLOSED' },
        repeat: { status: { in: OPEN }, isRepeat: true },
        all: {},
      };
      const q = f.q?.trim();
      const where: Prisma.ServiceTicketWhereInput = {
        AND: [
          base,
          views[f.view ?? 'open'],
          f.type ? { typeKey: f.type } : {},
          f.priority ? { priority: f.priority } : {},
          f.assignee === 'none' ? { assignedToId: null } : f.assignee === 'me' ? { assignedToId: auth.id } : f.assignee ? { assignedToId: f.assignee } : {},
          q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { summary: { contains: q, mode: 'insensitive' } }, { project: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] } }] } : {},
        ],
      };
      const priorityRank: Record<TicketPriority, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
      const [rows, open, unassigned, overdue, dueSoon, closed30, reschedule, repeat] = await Promise.all([
        tx.serviceTicket.findMany({
          where, take: 400, orderBy: [{ createdAt: 'desc' }],
          include: {
            project: { select: { id: true, code: true, name: true, city: true, phone: true, lead: { select: { assignedTo: { select: { name: true } } } } } },
            assignedTo: { select: { id: true, name: true } }, contract: { select: { code: true } },
          },
        }),
        tx.serviceTicket.count({ where: { ...base, status: { in: OPEN } } }),
        tx.serviceTicket.count({ where: { ...base, status: { in: OPEN }, assignedToId: null } }),
        tx.serviceTicket.count({ where: { AND: [base, overdueWhere(t0)] } }),
        tx.serviceTicket.count({ where: { AND: [base, { status: { in: OPEN } }, { OR: [{ scheduledFor: { gte: t0, lte: addDays(t0, 7) } }, { scheduledFor: null, dueDate: { gte: t0, lte: addDays(t0, 7) } }] }] } }),
        tx.serviceTicket.count({ where: { ...base, status: 'CLOSED', closedAt: { gte: addDays(t0, -30) } } }),
        tx.serviceTicket.count({ where: { ...base, status: 'RESCHEDULE' } }),
        tx.serviceTicket.count({ where: { ...base, status: { in: OPEN }, isRepeat: true } }),
      ]);
      // Most pressing first: overdue, then by priority, then the earliest date.
      const items = rows
        .map(({ project: { lead, ...project }, ...t }) => ({ ...t, project: { ...project, salesExec: lead?.assignedTo?.name ?? null }, overdue: isOverdue(t, t0) }))
        .sort((a, b) => {
          const open = Number(OPEN.includes(b.status)) - Number(OPEN.includes(a.status));
          if (open) return open;
          if (!OPEN.includes(a.status)) return 0;
          const od = Number(b.overdue) - Number(a.overdue);
          if (od) return od;
          const pr = priorityRank[a.priority] - priorityRank[b.priority];
          if (pr) return pr;
          const da = (a.scheduledFor ?? a.dueDate)?.getTime() ?? Infinity, db = (b.scheduledFor ?? b.dueDate)?.getTime() ?? Infinity;
          return da - db;
        });
      return plain({ items, counts: { open, unassigned, overdue, dueSoon, closed30, reschedule, repeat, firstTime: open - repeat } });
    });
  }

  /** The signed-in person's open tickets, for My day. */
  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await raiseDueVisits(tx, auth.companyId, auth.timezone);
      const t0 = todayUtc(auth.timezone);
      const rows = await tx.serviceTicket.findMany({
        where: { assignedToId: auth.id, status: { in: OPEN } }, orderBy: [{ scheduledFor: 'asc' }, { dueDate: 'asc' }], take: 100,
        select: { id: true, code: true, summary: true, status: true, priority: true, isComplaint: true, scheduledFor: true, dueDate: true, project: { select: { code: true, name: true, city: true, phone: true } } },
      });
      return plain({
        items: rows.map((t) => {
          const d = t.scheduledFor ?? t.dueDate;
          return { ...t, bucket: !d ? 'later' : d < t0 ? 'overdue' : d.getTime() === t0.getTime() || t.status === 'IN_PROGRESS' ? 'today' : 'later' };
        }),
      });
    });
  }

  private async checkKeys(tx: Tx, typeKey: string | undefined, issueKey: string | null | undefined) {
    if (typeKey !== undefined && !(await tx.serviceType.findFirst({ where: { kind: 'type', key: typeKey, active: true } }))) throw new BadRequestException('Choose a ticket type from the list');
    if (issueKey && !(await tx.serviceType.findFirst({ where: { kind: 'issue', key: issueKey, active: true } }))) throw new BadRequestException('Choose an issue category from the list');
  }

  @Post()
  @RequirePermissions('tickets.raise')
  create(@Auth() auth: AuthContext, @Body() dto: TicketDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureServiceDefaults(tx, auth.companyId);
      const p = await tx.project.findUnique({ where: { id: dto.projectId }, select: { id: true, code: true, name: true, status: true, managerId: true } });
      if (!p) throw new NotFoundException('Site not found');
      if (p.status === 'CANCELLED') throw new BadRequestException('This project was cancelled');
      await this.checkKeys(tx, dto.typeKey, dto.issueKey);
      const files = dto.files ?? [];
      if (files.some((k) => !ownsKey(auth.companyId, k))) throw new BadRequestException('Upload the attachments again');
      const complaint = !!dto.isComplaint;

      // A complaint soon after the site's last one is a repeat: the earlier fix did not hold.
      let repeatOf: { id: string; code: string } | null = null;
      if (complaint) {
        const { repeatComplaintDays } = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { repeatComplaintDays: true } });
        repeatOf = await tx.serviceTicket.findFirst({
          where: { projectId: p.id, isComplaint: true, status: { not: 'CANCELLED' }, createdAt: { gte: new Date(Date.now() - repeatComplaintDays * 86_400_000) } },
          orderBy: { createdAt: 'desc' }, select: { id: true, code: true },
        });
      }
      const amc = await tx.amcContract.findFirst({ where: { projectId: p.id, status: 'ACTIVE', startDate: { lte: todayUtc(auth.timezone) } }, select: { id: true } });
      const t = await tx.serviceTicket.create({
        data: {
          companyId: auth.companyId, code: await nextCode(tx, auth.companyId, 'ticket', auth.timezone), projectId: p.id, contractId: amc?.id ?? null,
          isComplaint: complaint, isRepeat: !!repeatOf, repeatOfId: repeatOf?.id ?? null,
          typeKey: dto.typeKey, issueKey: dto.issueKey || null, priority: dto.priority ?? 'MEDIUM', source: dto.source ?? (complaint ? 'call' : 'office'),
          summary: dto.summary.trim(), details: dto.details?.trim() || null, callerName: dto.callerName?.trim() || null, callerPhone: dto.callerPhone?.trim() || null,
          dueDate: dto.dueDate ? day(dto.dueDate) : null, files, createdById: auth.id,
        },
      });
      await ticketEvent(tx, auth.companyId, t.id, auth.id, complaint ? (repeatOf ? `Complaint logged: a repeat of ${repeatOf.code}` : 'Complaint logged') : 'Ticket raised');
      await tx.projectEvent.create({ data: { companyId: auth.companyId, projectId: p.id, userId: auth.id, text: `${complaint ? 'Complaint' : 'Service ticket'} ${t.code}: ${t.summary}` } });
      const assigners = await usersWithPermission(tx, 'tickets.assign');
      await notify(tx, auth.companyId, auth.id, [...assigners, ...(complaint ? [p.managerId] : [])], {
        kind: complaint ? 'complaint' : 'ticket', title: `${complaint ? (repeatOf ? 'Repeat complaint' : 'Complaint') : 'New ticket'} ${t.code}: ${p.name}`, body: t.summary, link: `/amc/tickets/${t.id}`,
      });
      return { id: t.id, code: t.code, isRepeat: t.isRepeat };
    });
  }

  private async load(tx: Tx, auth: AuthContext, id: string) {
    const t = await tx.serviceTicket.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Ticket not found');
    if (!auth.permissions.has('amc.view') && t.assignedToId !== auth.id && t.createdById !== auth.id) throw new NotFoundException('Ticket not found');
    return t;
  }

  private rights(auth: AuthContext, t: ServiceTicket) {
    const assign = auth.permissions.has('tickets.assign');
    const mine = t.assignedToId === auth.id;
    const open = OPEN.includes(t.status);
    return {
      edit: open && (assign || (t.createdById === auth.id && t.status === 'OPEN')),
      assign: open && assign,
      start: (mine || assign) && !!t.assignedToId && (t.status === 'SCHEDULED' || t.status === 'RESCHEDULE'),
      reschedule: mine && (t.status === 'SCHEDULED' || t.status === 'IN_PROGRESS'),
      close: open && (assign || (mine && t.status !== 'OPEN')),
      reopen: assign && t.status === 'CLOSED',
      cancel: open && assign,
      note: true,
    };
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const base = await this.load(tx, auth, id);
      const t = await tx.serviceTicket.findUniqueOrThrow({
        where: { id },
        include: {
          project: { select: { id: true, code: true, name: true, phone: true, email: true, address: true, city: true, pincode: true, siteLat: true, locationLink: true, siteLng: true, capacityKw: true, systemType: true, status: true, lead: { select: { assignedTo: { select: { name: true } } } } } },
          contract: { select: { id: true, code: true, packageName: true, startDate: true, endDate: true, status: true } },
          visit: { select: { seq: true, of: true, dueDate: true } },
          assignedTo: { select: { id: true, name: true, phone: true } }, createdBy: { select: { name: true } }, closedBy: { select: { name: true } },
          events: { orderBy: { createdAt: 'desc' }, include: { user: { select: { name: true } } } },
        },
      });
      const [repeatOf, history] = await Promise.all([
        t.repeatOfId ? tx.serviceTicket.findUnique({ where: { id: t.repeatOfId }, select: { id: true, code: true, summary: true, createdAt: true, status: true } }) : null,
        auth.permissions.has('amc.view')
          ? tx.serviceTicket.findMany({ where: { projectId: t.projectId, id: { not: id } }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, code: true, summary: true, status: true, isComplaint: true, createdAt: true, closedAt: true } })
          : [],
      ]);
      const { lead, ...project } = t.project;
      return plain({ ...t, project: { ...project, salesExec: lead?.assignedTo?.name ?? null }, repeatOf, history, overdue: isOverdue(t, todayUtc(auth.timezone)), can: this.rights(auth, base) });
    });
  }

  @Patch(':id')
  edit(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TicketEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!this.rights(auth, t).edit) throw new ForbiddenException('You cannot edit this ticket');
      await this.checkKeys(tx, dto.typeKey, dto.issueKey);
      const changes: string[] = [];
      if (dto.priority && dto.priority !== t.priority) changes.push(`priority ${t.priority.toLowerCase()} → ${dto.priority.toLowerCase()}`);
      if (dto.dueDate !== undefined && iso(t.dueDate) !== (dto.dueDate ?? null)) changes.push(`due date ${dto.dueDate ?? 'removed'}`);
      await tx.serviceTicket.update({
        where: { id },
        data: {
          ...(dto.typeKey && { typeKey: dto.typeKey }), ...(dto.issueKey !== undefined && { issueKey: dto.issueKey || null }), ...(dto.priority && { priority: dto.priority }),
          ...(dto.summary && { summary: dto.summary.trim() }), ...(dto.details !== undefined && { details: dto.details?.trim() || null }),
          ...(dto.callerName !== undefined && { callerName: dto.callerName?.trim() || null }), ...(dto.callerPhone !== undefined && { callerPhone: dto.callerPhone?.trim() || null }),
          ...(dto.dueDate !== undefined && { dueDate: dto.dueDate ? day(dto.dueDate) : null }),
        },
      });
      await ticketEvent(tx, auth.companyId, id, auth.id, changes.length ? `Edited: ${changes.join(', ')}` : 'Details edited');
      return { ok: true };
    });
  }

  /** Give the ticket to someone for a date (or take it back). A new date also answers a reschedule request. */
  @Post(':id/assign')
  @RequirePermissions('tickets.assign')
  assign(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!OPEN.includes(t.status)) throw new BadRequestException('This ticket is closed');
      if (!dto.assignedToId) {
        await tx.serviceTicket.update({ where: { id }, data: { assignedToId: null, scheduledFor: null, status: 'OPEN', rescheduleNote: null } });
        await ticketEvent(tx, auth.companyId, id, auth.id, 'Taken back: nobody is on it now');
        return { ok: true };
      }
      const u = await tx.user.findUnique({ where: { id: dto.assignedToId }, select: { id: true, name: true, status: true } });
      if (!u || u.status !== 'ACTIVE') throw new BadRequestException('Choose an active person');
      const t0 = todayUtc(auth.timezone);
      const date = dto.scheduledFor ? day(dto.scheduledFor) : (t.dueDate && t.dueDate > t0 ? t.dueDate : t0);
      if (date < t0) throw new BadRequestException('The visit date cannot be in the past');
      await tx.serviceTicket.update({
        where: { id },
        data: { assignedToId: u.id, scheduledFor: date, rescheduleNote: null, status: t.status === 'IN_PROGRESS' && t.assignedToId === u.id ? 'IN_PROGRESS' : 'SCHEDULED' },
      });
      const text = t.assignedToId === u.id ? `Visit moved to ${iso(date)}` : `Given to ${u.name} for ${iso(date)}`;
      await ticketEvent(tx, auth.companyId, id, auth.id, text);
      await notify(tx, auth.companyId, auth.id, [u.id], { kind: 'ticket_assigned', title: `${t.code}: visit on ${iso(date)}`, body: t.summary, link: `/amc/tickets/${id}` });
      return { ok: true };
    });
  }

  @Post(':id/start')
  start(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!this.rights(auth, t).start) throw new BadRequestException('This ticket cannot be started now');
      await tx.serviceTicket.update({ where: { id }, data: { status: 'IN_PROGRESS', rescheduleNote: null } });
      await ticketEvent(tx, auth.companyId, id, auth.id, 'Work started');
      return { ok: true };
    });
  }

  /** The person on it cannot make the date: the coordinator gives it a new one. */
  @Post(':id/reschedule')
  reschedule(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!this.rights(auth, t).reschedule) throw new BadRequestException('Only the person on this ticket can ask for another date');
      await tx.serviceTicket.update({ where: { id }, data: { status: 'RESCHEDULE', rescheduleNote: dto.note.trim() } });
      await ticketEvent(tx, auth.companyId, id, auth.id, `Needs another date: ${dto.note.trim()}`);
      await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'tickets.assign'), { kind: 'ticket_reschedule', title: `${t.code} needs another date`, body: dto.note.trim(), link: `/amc/tickets/${id}` });
      return { ok: true };
    });
  }

  /** The service forms for this ticket's type, and what has been filled. */
  @Get(':id/forms')
  forms(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      return { ...(await formsFor(tx, { ticketId: id }, 'SERVICE', t.typeKey)), canFill: this.mayFill(auth, t) };
    });
  }

  @Post(':id/forms/:templateId')
  fillForm(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('templateId', ParseUUIDPipe) templateId: string, @Body() dto: AnswersDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!this.mayFill(auth, t)) throw new ForbiddenException('You cannot fill in this form now');
      const project = await tx.project.findUnique({ where: { id: t.projectId }, select: { leadId: true } });
      return saveResponse(tx, auth.companyId, auth.id, templateId, { ticketId: id, leadId: project?.leadId ?? null }, 'SERVICE', t.typeKey, dto.answers);
    });
  }

  /** The person on the ticket while it is open; someone who assigns tickets, also after it is closed. */
  private mayFill(auth: AuthContext, t: ServiceTicket) {
    if (t.status === 'CANCELLED') return false;
    if (auth.permissions.has('tickets.assign')) return true;
    return t.assignedToId === auth.id && OPEN.includes(t.status);
  }

  @Post(':id/close')
  close(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!this.rights(auth, t).close) throw new BadRequestException('You cannot close this ticket');
      await assertRequiredForms(tx, { ticketId: id }, 'SERVICE', t.typeKey);
      const files = dto.files ?? [];
      if (files.some((k) => !ownsKey(auth.companyId, k))) throw new BadRequestException('Upload the photos again');
      await tx.serviceTicket.update({ where: { id }, data: { status: 'CLOSED', resolution: dto.resolution.trim(), closeFiles: files, closedAt: new Date(), closedById: auth.id, rescheduleNote: null } });
      await ticketEvent(tx, auth.companyId, id, auth.id, `Closed: ${dto.resolution.trim()}`);
      await notify(tx, auth.companyId, auth.id, [t.createdById], { kind: 'ticket_closed', title: `${t.code} closed`, body: dto.resolution.trim(), link: `/amc/tickets/${id}` });
      return { ok: true };
    });
  }

  @Post(':id/reopen')
  @RequirePermissions('tickets.assign')
  reopen(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (t.status !== 'CLOSED') throw new BadRequestException('Only a closed ticket can be reopened');
      const t0 = todayUtc(auth.timezone);
      const back = !!t.assignedToId;
      await tx.serviceTicket.update({ where: { id }, data: { status: back ? 'SCHEDULED' : 'OPEN', scheduledFor: back ? t0 : null, closedAt: null, closedById: null } });
      await ticketEvent(tx, auth.companyId, id, auth.id, `Reopened: ${dto.note.trim()}`);
      await notify(tx, auth.companyId, auth.id, [t.assignedToId], { kind: 'ticket_reopened', title: `${t.code} reopened`, body: dto.note.trim(), link: `/amc/tickets/${id}` });
      return { ok: true };
    });
  }

  @Post(':id/cancel')
  @RequirePermissions('tickets.assign')
  cancel(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (!OPEN.includes(t.status)) throw new BadRequestException('This ticket is already closed');
      await tx.serviceTicket.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: dto.note.trim() } });
      await ticketEvent(tx, auth.companyId, id, auth.id, `Cancelled: ${dto.note.trim()}`);
      await notify(tx, auth.companyId, auth.id, [t.assignedToId], { kind: 'ticket_cancelled', title: `${t.code} cancelled`, body: dto.note.trim(), link: `/amc/tickets/${id}` });
      return { ok: true };
    });
  }

  @Post(':id/notes')
  note(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.load(tx, auth, id);
      await ticketEvent(tx, auth.companyId, id, auth.id, dto.note.trim(), true);
      return { ok: true };
    });
  }
}
