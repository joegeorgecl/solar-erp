import { cleanConsumerNumber } from './defaults';
import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsObject, IsEmail, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule } from '../common/auth';
import { todayRange } from '../common/dates';
import { ownsKey } from '../common/files.controller';
import { distanceM } from '../common/geo';
import { WaSender } from '../whatsapp/wa-sender';
import { dateParts, waAuto } from '../whatsapp/wa';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { notify } from '../common/notify';
import { assertCanMoveTo } from './closing';
import { leadScope } from './scope';
import { assertRequiredForms, formsFor, saveResponse } from '../forms/forms';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const INTENTS = ['HOT', 'WARM', 'COLD'] as const;
/** A check-in further than this from the pinned site is flagged. */
export const FAR_FROM_SITE_M = 500;

class GpsDto {
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
  @IsOptional() @IsNumber() @Min(0) accuracy?: number;
}

class VisitDto {
  @IsUUID() leadId: string;
  @IsDateString() scheduledAt: string;
  @IsString() @MinLength(1) @MaxLength(80) purpose: string;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) notes?: string | null;
  /** null = not assigned yet (a manager picks someone later) */
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
}

class UpdateVisitDto {
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) purpose?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @nullable() @IsUUID() assignedToId?: string | null;
}

class CheckOutDto {
  @IsOptional() @IsLatitude() lat?: number;
  @IsOptional() @IsLongitude() lng?: number;
  @IsOptional() @IsNumber() @Min(0) accuracy?: number;
  @IsString() @MinLength(1) @MaxLength(80) outcome: string;
  @IsOptional() @IsString() @MaxLength(4000) remark?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) photos?: string[];
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @nullable() @IsDateString() nextFollowUpAt?: string | null;
  @IsOptional() @IsIn(INTENTS) intent?: (typeof INTENTS)[number];
  /** Filled in on a site survey: the KSEB consumer number and the customer's email. */
  @IsOptional() @nullable() @IsString() @MaxLength(30) consumerNumber?: string | null;
  @IsOptional() @nullable() @IsEmail() email?: string | null;
}

class CancelDto {
  @IsString() @MinLength(1) @MaxLength(500) reason: string;
}

class VisitQuery {
  @IsOptional() @IsIn(['unassigned', 'upcoming', 'closed', 'all']) tab?: string;
  @IsOptional() @IsUUID() assignedToId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) size?: number; // the calendar asks for a whole month
  @IsOptional() @IsString() q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) page?: number;
}

export const visitInclude = {
  lead: { select: { id: true, code: true, name: true, phone: true, email: true, address: true, city: true, intent: true, siteLat: true, siteLng: true, locationLink: true, stageId: true, consumerNumber: true, sectionCode: true } },
  assignedTo: { select: { id: true, name: true, phone: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.VisitInclude;

/** Visits someone may see: the ones given to them, plus visits on leads they can see. */
export async function visitScope(tx: Tx, auth: AuthContext): Promise<Prisma.VisitWhereInput> {
  const mine: Prisma.VisitWhereInput = { assignedToId: auth.id };
  try {
    const leads = await leadScope(tx, auth);
    return Object.keys(leads).length ? { OR: [mine, { lead: leads }] } : {};
  } catch {
    return mine; // no lead permission at all: only their own visits
  }
}

const fmt = (tz: string, d: Date) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(d);

class AnswersDto {
  @IsObject() answers: Record<string, unknown>;
}

const isSurvey = (purpose: string) => /survey/i.test(purpose);

@Controller('sales/visits')
@RequireModule('sales')
export class VisitsController {
  constructor(private prisma: PrismaService, private sender: WaSender) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: VisitQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const scope = await visitScope(tx, auth);
      const base: Prisma.VisitWhereInput[] = [scope];
      if (q.assignedToId) base.push({ assignedToId: q.assignedToId });
      if (q.leadId) base.push({ leadId: q.leadId });
      if (q.from || q.to) base.push({ scheduledAt: { ...(q.from && { gte: new Date(q.from) }), ...(q.to && { lt: new Date(q.to) }) } });
      if (q.q?.trim()) {
        const t = q.q.trim();
        base.push({ lead: { OR: [{ name: { contains: t, mode: 'insensitive' } }, { phone: { contains: t } }, { code: { contains: t, mode: 'insensitive' } }, { city: { contains: t, mode: 'insensitive' } }] } });
      }
      const tabs: Record<string, Prisma.VisitWhereInput> = {
        unassigned: { assignedToId: null, status: 'SCHEDULED' },
        upcoming: { assignedToId: { not: null }, status: { in: ['SCHEDULED', 'CHECKED_IN'] } },
        closed: { status: { in: ['COMPLETED', 'CANCELLED'] } },
        all: {},
      };
      const tab = q.tab ?? 'upcoming';
      const where = { AND: [...base, tabs[tab]] };
      const take = q.size ?? 50;
      const [items, total, ...counts] = await Promise.all([
        tx.visit.findMany({
          where,
          include: visitInclude,
          orderBy: { scheduledAt: tab === 'closed' || tab === 'all' ? 'desc' : 'asc' },
          skip: ((q.page ?? 1) - 1) * take,
          take,
        }),
        tx.visit.count({ where }),
        ...Object.values(tabs).map((t) => tx.visit.count({ where: { AND: [...base, t] } })),
      ]);
      return { items, total, pageSize: take, counts: Object.fromEntries(Object.keys(tabs).map((k, i) => [k, counts[i]])) };
    });
  }

  /** The phone screen: my visits for today, plus earlier ones I never did. */
  @Get('my-day')
  myDay(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const { start, end } = todayRange(auth.timezone);
      const [today, overdue] = await Promise.all([
        tx.visit.findMany({
          where: { assignedToId: auth.id, OR: [{ scheduledAt: { gte: start, lt: end } }, { status: 'CHECKED_IN' }] },
          include: visitInclude,
          orderBy: { scheduledAt: 'asc' },
        }),
        tx.visit.findMany({
          where: { assignedToId: auth.id, status: 'SCHEDULED', scheduledAt: { lt: start } },
          include: visitInclude,
          orderBy: { scheduledAt: 'asc' },
          take: 20,
        }),
      ]);
      const stages = await tx.leadStage.findMany({ orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, color: true, kind: true } });
      return { today, overdue, stages };
    });
  }

  /** Every site survey form filled in for a lead, newest first (shown on the lead's Tools). */
  @Get('lead/:leadId/forms')
  leadForms(@Auth() auth: AuthContext, @Param('leadId', ParseUUIDPipe) leadId: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkLead(tx, auth, leadId);
      return tx.formResponse.findMany({
        where: { leadId, visitId: { not: null } },
        include: { filledBy: { select: { id: true, name: true } }, visit: { select: { id: true, purpose: true, scheduledAt: true, status: true } } },
        orderBy: { updatedAt: 'desc' },
      });
    });
  }

  /** The survey forms for this visit: which ones to fill, and what has been filled. */
  @Get(':id/forms')
  forms(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const v = await this.findVisible(tx, auth, id);
      if (!isSurvey(v.purpose)) return { templates: [], responses: [], canFill: false };
      return { ...(await formsFor(tx, { visitId: id }, 'SURVEY')), canFill: this.mayFill(auth, v) };
    });
  }

  @Post(':id/forms/:templateId')
  fillForm(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('templateId', ParseUUIDPipe) templateId: string, @Body() dto: AnswersDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const v = await this.findVisible(tx, auth, id);
      if (!isSurvey(v.purpose)) throw new BadRequestException('Forms are filled on site survey visits');
      if (!this.mayFill(auth, v)) throw new ForbiddenException(v.status === 'SCHEDULED' ? 'Check in first' : 'You cannot fill in this form');
      return saveResponse(tx, auth.companyId, auth.id, templateId, { visitId: id, leadId: v.leadId }, 'SURVEY', undefined, dto.answers);
    });
  }

  /** The person on the visit once they have checked in; a manager any time after. */
  private mayFill(auth: AuthContext, v: { status: string; assignedToId: string | null }) {
    if (v.status !== 'CHECKED_IN' && v.status !== 'COMPLETED') return false;
    return v.assignedToId === auth.id || auth.permissions.has('visits.manage');
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, (tx) => this.findVisible(tx, auth, id));
  }

  @Post()
  async create(@Auth() auth: AuthContext, @Body() dto: VisitDto) {
    const { visit, wa } = await this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkLead(tx, auth, dto.leadId);
      const assignedToId = dto.assignedToId ?? null;
      if (assignedToId) await this.checkAssignee(tx, auth, assignedToId);
      const visit = await tx.visit.create({
        data: {
          companyId: auth.companyId,
          leadId: dto.leadId,
          scheduledAt: new Date(dto.scheduledAt),
          purpose: dto.purpose.trim(),
          notes: dto.notes?.trim() || null,
          assignedToId,
          createdById: auth.id,
        },
        include: visitInclude,
      });
      await this.tellAssignee(tx, auth, visit);
      await this.log(tx, auth, dto.leadId, 'Visit scheduled', `${visit.purpose} on ${fmt(auth.timezone, visit.scheduledAt)}${visit.assignedTo ? ` with ${visit.assignedTo.name}` : ''}`, visit.id);
      const wa = await waAuto(tx, auth.companyId, 'visit_scheduled', { phone: visit.lead.phone, name: visit.lead.name, leadId: visit.lead.id }, this.waValues(auth, visit));
      return { visit, wa };
    });
    if (wa) this.sender.kick();
    return visit;
  }

  /** Values for the visit WhatsApp templates. */
  private waValues(auth: AuthContext, v: { purpose: string; scheduledAt: Date; lead: { name: string }; assignedTo: { name: string } | null }) {
    return { name: v.lead.name, purpose: v.purpose.toLowerCase(), ...dateParts(auth.timezone, v.scheduledAt), staff: v.assignedTo?.name ?? 'Our team member' };
  }

  @Patch(':id')
  async update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVisitDto) {
    const { updated, wa } = await this.prisma.tenant(auth.companyId, async (tx) => {
      const v = await this.findVisible(tx, auth, id);
      if (v.status !== 'SCHEDULED') throw new BadRequestException('Only a visit that has not started can be changed');
      const mine = v.createdById === auth.id || v.assignedToId === auth.id;
      if (!mine && !auth.permissions.has('visits.manage')) throw new ForbiddenException('You can only change visits you scheduled or that are given to you');
      if (dto.assignedToId !== undefined && dto.assignedToId !== v.assignedToId && dto.assignedToId) await this.checkAssignee(tx, auth, dto.assignedToId);
      if (dto.assignedToId === null && v.assignedToId && v.assignedToId !== auth.id && !auth.permissions.has('visits.manage')) {
        throw new ForbiddenException('You cannot take a visit away from someone else');
      }
      const updated = await tx.visit.update({
        where: { id },
        data: {
          ...(dto.scheduledAt && { scheduledAt: new Date(dto.scheduledAt) }),
          ...(dto.scheduledAt && new Date(dto.scheduledAt).getTime() !== v.scheduledAt.getTime() && { rescheduled: { increment: 1 } }),
          ...(dto.purpose && { purpose: dto.purpose.trim() }),
          ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
          ...(dto.assignedToId !== undefined && { assignedToId: dto.assignedToId }),
        },
        include: visitInclude,
      });
      const changes: string[] = [];
      if (dto.scheduledAt && +new Date(dto.scheduledAt) !== +v.scheduledAt) changes.push(`moved to ${fmt(auth.timezone, updated.scheduledAt)}`);
      if (dto.assignedToId !== undefined && dto.assignedToId !== v.assignedToId) changes.push(updated.assignedTo ? `given to ${updated.assignedTo.name}` : 'unassigned');
      if (dto.assignedToId && dto.assignedToId !== v.assignedToId) await this.tellAssignee(tx, auth, updated);
      if (changes.length) await this.log(tx, auth, v.leadId, 'Visit changed', `${updated.purpose}: ${changes.join(', ')}`, id);
      const moved = !!dto.scheduledAt && +new Date(dto.scheduledAt) !== +v.scheduledAt;
      const wa = moved && (await waAuto(tx, auth.companyId, 'visit_rescheduled', { phone: updated.lead.phone, name: updated.lead.name, leadId: updated.lead.id }, this.waValues(auth, updated)));
      return { updated, wa };
    });
    if (wa) this.sender.kick();
    return updated;
  }

  @Post(':id/check-in')
  checkIn(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GpsDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const v = await this.findVisible(tx, auth, id);
      if (v.status !== 'SCHEDULED') throw new BadRequestException(v.status === 'CHECKED_IN' ? 'Already checked in' : 'This visit is closed');
      if (v.assignedToId && v.assignedToId !== auth.id) throw new ForbiddenException(`This visit is given to ${v.assignedTo?.name}`);
      await this.requireDayStarted(tx, auth);
      const other = await tx.visit.findFirst({ where: { assignedToId: auth.id, status: 'CHECKED_IN' }, include: { lead: { select: { name: true } } } });
      if (other) throw new BadRequestException(`Check out of your visit to ${other.lead.name} first`);

      const now = new Date();
      const here = { lat: dto.lat, lng: dto.lng };
      let distance: number | null = null;
      let pinned = false;
      if (v.lead.siteLat != null && v.lead.siteLng != null) {
        distance = Math.round(distanceM(here, { lat: v.lead.siteLat, lng: v.lead.siteLng }));
      } else if ((dto.accuracy ?? 0) <= 100) {
        // First visit: remember where the site is, so later visits can be checked against it.
        await tx.lead.update({ where: { id: v.leadId }, data: { siteLat: dto.lat, siteLng: dto.lng } });
        pinned = true;
      }
      await tx.locationPing.create({ data: { companyId: auth.companyId, userId: auth.id, at: now, lat: dto.lat, lng: dto.lng, accuracy: dto.accuracy, kind: 'visit_in' } });
      const updated = await tx.visit.update({
        where: { id },
        data: { status: 'CHECKED_IN', assignedToId: auth.id, checkInAt: now, checkInLat: dto.lat, checkInLng: dto.lng, checkInAccuracy: dto.accuracy, checkInDistance: distance },
        include: visitInclude,
      });
      const where = pinned ? 'site location saved' : distance == null ? 'location too rough to pin the site' : distance > FAR_FROM_SITE_M ? `${km(distance)} from the site` : 'at the site';
      await this.log(tx, auth, v.leadId, 'Checked in', `${v.purpose}: ${where}`, id, { distance, pinned });
      return { visit: updated, distance, pinned, far: distance != null && distance > FAR_FROM_SITE_M };
    });
  }

  @Post(':id/check-out')
  checkOut(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CheckOutDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const v = await this.findVisible(tx, auth, id);
      if (v.status !== 'CHECKED_IN') throw new BadRequestException('Check in first');
      if (v.assignedToId !== auth.id) throw new ForbiddenException('Only the person who checked in can check out');
      if (isSurvey(v.purpose)) await assertRequiredForms(tx, { visitId: id }, 'SURVEY');
      const photos = dto.photos ?? [];
      if (photos.some((k) => !ownsKey(auth.companyId, k) || !k.includes('/visit/'))) throw new BadRequestException('Unknown photo');
      const now = new Date();
      if (dto.lat != null && dto.lng != null) {
        await tx.locationPing.create({ data: { companyId: auth.companyId, userId: auth.id, at: now, lat: dto.lat, lng: dto.lng, accuracy: dto.accuracy, kind: 'visit_out' } });
      }
      const updated = await tx.visit.update({
        where: { id },
        data: { status: 'COMPLETED', checkOutAt: now, checkOutLat: dto.lat, checkOutLng: dto.lng, outcome: dto.outcome.trim(), remark: dto.remark?.trim() || null, photos },
        include: visitInclude,
      });
      const minutes = Math.max(1, Math.round((now.getTime() - v.checkInAt!.getTime()) / 60000));

      // The visit report also updates the lead, like logging a visit on the lead page.
      await tx.leadActivity.create({
        data: {
          companyId: auth.companyId, leadId: v.leadId, userId: auth.id, type: 'VISIT', outcome: dto.outcome.trim(), remark: dto.remark?.trim() || null,
          data: { visitId: id, purpose: v.purpose, minutes, photos: photos.length, distance: v.checkInDistance },
        },
      });
      const data: Prisma.LeadUpdateInput = { lastActivityAt: now };
      if (dto.remark?.trim()) data.latestRemark = dto.remark.trim();
      if (dto.nextFollowUpAt !== undefined) data.nextFollowUpAt = dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt) : null;
      if (dto.intent) data.intent = dto.intent;
      if (dto.consumerNumber !== undefined) {
        const c = cleanConsumerNumber(dto.consumerNumber);
        data.consumerNumber = c?.consumerNumber ?? null;
        data.sectionCode = c?.sectionCode ?? null;
      }
      if (dto.email !== undefined) data.email = dto.email?.trim().toLowerCase() || null;
      await tx.lead.update({ where: { id: v.leadId }, data });
      if (dto.stageId && dto.stageId !== v.lead.stageId) {
        const [from, to] = await Promise.all([tx.leadStage.findUnique({ where: { id: v.lead.stageId } }), tx.leadStage.findUnique({ where: { id: dto.stageId } })]);
        if (!to) throw new BadRequestException('Unknown stage');
        await assertCanMoveTo(tx, auth.companyId, to);
        await tx.lead.update({ where: { id: v.leadId }, data: { stageId: to.id, closedAt: to.kind !== 'OPEN' ? now : null } });
        await tx.leadActivity.create({ data: { companyId: auth.companyId, leadId: v.leadId, userId: auth.id, type: 'STAGE', data: { from: from?.name, to: to.name } } });
      }
      return updated;
    });
  }

  @Post(':id/cancel')
  cancel(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const v = await this.findVisible(tx, auth, id);
      if (v.status !== 'SCHEDULED') throw new BadRequestException('Only a visit that has not started can be cancelled');
      const mine = v.createdById === auth.id || v.assignedToId === auth.id;
      if (!mine && !auth.permissions.has('visits.manage')) throw new ForbiddenException('You can only cancel visits you scheduled or that are given to you');
      const updated = await tx.visit.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: dto.reason.trim() }, include: visitInclude });
      await this.log(tx, auth, v.leadId, 'Visit cancelled', `${v.purpose} on ${fmt(auth.timezone, v.scheduledAt)}: ${dto.reason.trim()}`, id);
      return updated;
    });
  }

  private tellAssignee(tx: Tx, auth: AuthContext, v: { id: string; purpose: string; scheduledAt: Date; assignedToId: string | null; lead: { name: string } }) {
    return notify(tx, auth.companyId, auth.id, [v.assignedToId], {
      kind: 'visit_assigned', title: `Visit for you: ${v.lead.name}`, body: `${v.purpose} on ${fmt(auth.timezone, v.scheduledAt)} · from ${auth.name}`, link: '/my-day',
    });
  }

  private async findVisible(tx: Tx, auth: AuthContext, id: string) {
    const v = await tx.visit.findFirst({ where: { AND: [await visitScope(tx, auth), { id }] }, include: visitInclude });
    if (!v) throw new NotFoundException('Visit not found');
    return v;
  }

  private async checkLead(tx: Tx, auth: AuthContext, leadId: string) {
    let ok = 0;
    try {
      ok = await tx.lead.count({ where: { AND: [await leadScope(tx, auth), { id: leadId }] } });
    } catch {
      /* no lead permissions */
    }
    if (!ok) throw new BadRequestException('Unknown lead');
  }

  private async checkAssignee(tx: Tx, auth: AuthContext, userId: string) {
    if (userId !== auth.id && !auth.permissions.has('visits.manage')) throw new ForbiddenException('You can only schedule visits for yourself, or leave them unassigned');
    const u = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
    if (!u || u.status !== 'ACTIVE') throw new BadRequestException('Pick an active user');
  }

  private async requireDayStarted(tx: Tx, auth: AuthContext) {
    const day = await tx.attendanceDay.findFirst({ where: { userId: auth.id, outAt: null, inAt: { gte: todayRange(auth.timezone).start } } });
    if (!day) throw new BadRequestException('Start your day first');
  }

  private log(tx: Tx, auth: AuthContext, leadId: string, outcome: string, remark: string, visitId: string, extra: object = {}) {
    return tx.leadActivity.create({ data: { companyId: auth.companyId, leadId, userId: auth.id, type: 'VISIT', outcome, remark, data: { visitId, ...extra } } });
  }
}

function km(m: number) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
}
