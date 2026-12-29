import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { dayKey, todayRange } from '../common/dates';
import { distanceM, routeKm } from '../common/geo';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { teamUserIds } from '../sales/scope';
import { autoCloseDays } from '../hr/hr';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class GpsDto {
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
  @IsOptional() @IsNumber() @Min(0) accuracy?: number;
}

class StartDto extends GpsDto {
  @IsOptional() @IsInt() @Min(0) @Max(9_999_999) odometer?: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class EndDto extends GpsDto {
  @IsOptional() @IsInt() @Min(0) @Max(9_999_999) odometer?: number;
}

class PointDto extends GpsDto {
  @IsDateString() at: string;
}

class PingDto {
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PointDto) points: PointDto[];
}

class ReportQuery {
  @IsDateString() from: string; // YYYY-MM-DD, company days, inclusive
  @IsDateString() to: string;
  @IsOptional() @IsUUID() userId?: string;
}

class RouteQuery {
  @IsUUID() userId: string;
  @IsOptional() @IsDateString() date?: string; // YYYY-MM-DD, default today
}

export const LOCATION_KINDS = ['office', 'warehouse', 'branch', 'site', 'other'];

class LocationDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsOptional() @IsIn(LOCATION_KINDS) kind?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(300) address?: string | null;
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
  @IsInt() @Min(25) @Max(5000) radius: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

class SettingsDto {
  @nullable() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Use a time like 09:45' }) lateAfter: string | null;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(24) fullDayHours?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.5) @Max(24) halfDayHours?: number;
  @IsOptional() @nullable() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Use a time like 21:00' }) autoCloseAt?: string | null;
}

/** "2026-12-22" as the Date stored in a DATE column. */
const asDate = (key: string) => new Date(`${key}T00:00:00Z`);
/** Minutes past midnight of a moment, in the company's zone. */
function localMinutes(tz: string, at: Date) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).split(':').map(Number);
  return h * 60 + m;
}

/**
 * Starting and ending the working day, GPS points while on duty, and the views managers use
 * (attendance report, live map). Available when the plan has Sales or HR.
 */
@Controller('attendance')
export class AttendanceController {
  constructor(private prisma: PrismaService) {}

  /** My day: whether I've started, and the work locations near which I may start. */
  @Get('today')
  today(@Auth() auth: AuthContext) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const policy = await this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { autoCloseAt: true } });
      await autoCloseDays(tx, auth.timezone, policy.autoCloseAt, [auth.id]);
      const [day, locations] = await Promise.all([
        tx.attendanceDay.findUnique({ where: { companyId_userId_date: { companyId: auth.companyId, userId: auth.id, date: asDate(dayKey(auth.timezone, new Date())) } }, include: { location: { select: { name: true } } } }),
        tx.workLocation.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
      ]);
      const field = auth.permissions.has('attendance.anywhere');
      let km: number | null = day?.routeKm ?? null;
      if (day && !day.outAt) km = routeKm(await this.points(tx, auth.id, day.inAt, new Date()));
      return { day, km, locations, field, anywhere: field || locations.length === 0 };
    });
  }

  @Post('start')
  start(@Auth() auth: AuthContext, @Body() dto: StartDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const now = new Date();
      const date = asDate(dayKey(auth.timezone, now));
      const existing = await tx.attendanceDay.findUnique({ where: { companyId_userId_date: { companyId: auth.companyId, userId: auth.id, date } } });
      if (existing) throw new BadRequestException(existing.outAt ? 'You already ended your day today' : 'Your day has already started');

      const locations = await tx.workLocation.findMany({ where: { active: true } });
      const here = { lat: dto.lat, lng: dto.lng };
      const slack = Math.min(dto.accuracy ?? 0, 100); // give the benefit of the doubt for rough GPS, up to 100 m
      const nearest = locations
        .map((l) => ({ l, d: Math.round(distanceM(here, l)) }))
        .sort((a, b) => a.d - b.d)[0];
      const inside = nearest && nearest.d - slack <= nearest.l.radius;
      const field = auth.permissions.has('attendance.anywhere');
      if (locations.length && !inside && !field) {
        const away = nearest.d >= 1000 ? `${(nearest.d / 1000).toFixed(1)} km` : `${nearest.d} m`;
        throw new BadRequestException(`You are ${away} from ${nearest.l.name}. Start your day at a work location.`);
      }
      if (field && dto.odometer == null) throw new BadRequestException('Enter the odometer reading');

      const company = await this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { lateAfter: true } });
      let late = false;
      if (company.lateAfter) {
        const [h, m] = company.lateAfter.split(':').map(Number);
        late = localMinutes(auth.timezone, now) > h * 60 + m;
      }
      await tx.locationPing.create({ data: { companyId: auth.companyId, userId: auth.id, at: now, lat: dto.lat, lng: dto.lng, accuracy: dto.accuracy, kind: 'day_in' } });
      return tx.attendanceDay.create({
        data: {
          companyId: auth.companyId, userId: auth.id, date, inAt: now, inLat: dto.lat, inLng: dto.lng, inAccuracy: dto.accuracy,
          locationId: inside ? nearest.l.id : null, inDistance: nearest ? nearest.d : null, late,
          startOdometer: dto.odometer ?? null, note: dto.note?.trim() || null,
        },
      });
    });
  }

  @Post('end')
  end(@Auth() auth: AuthContext, @Body() dto: EndDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const day = await this.openDay(tx, auth);
      if (!day) throw new BadRequestException('Your day has not started');
      const open = await tx.visit.findFirst({ where: { assignedToId: auth.id, status: 'CHECKED_IN' }, include: { lead: { select: { name: true } } } });
      if (open) throw new BadRequestException(`Check out of your visit to ${open.lead.name} first`);
      if (auth.permissions.has('attendance.anywhere') && day.startOdometer != null) {
        if (dto.odometer == null) throw new BadRequestException('Enter the odometer reading');
        if (dto.odometer < day.startOdometer) throw new BadRequestException(`The reading can't be less than this morning's (${day.startOdometer})`);
      }
      const now = new Date();
      await tx.locationPing.create({ data: { companyId: auth.companyId, userId: auth.id, at: now, lat: dto.lat, lng: dto.lng, accuracy: dto.accuracy, kind: 'day_out' } });
      const km = routeKm(await this.points(tx, auth.id, day.inAt, now));
      return tx.attendanceDay.update({
        where: { id: day.id },
        data: { outAt: now, outLat: dto.lat, outLng: dto.lng, endOdometer: dto.odometer ?? null, routeKm: km },
      });
    });
  }

  /** The phone sends its position every few minutes while the day is on. Points are batched if the signal was lost. */
  @Post('ping')
  ping(@Auth() auth: AuthContext, @Body() dto: PingDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const day = await this.openDay(tx, auth);
      if (!day) return { saved: 0, onDuty: false };
      const now = Date.now();
      const good = dto.points.filter((p) => {
        const t = new Date(p.at).getTime();
        return t >= day.inAt.getTime() && t <= now + 60_000 && (p.accuracy ?? 0) <= 500;
      });
      if (good.length) {
        await tx.locationPing.createMany({
          data: good.map((p) => ({ companyId: auth.companyId, userId: auth.id, at: new Date(p.at), lat: p.lat, lng: p.lng, accuracy: p.accuracy })),
        });
      }
      return { saved: good.length, onDuty: true };
    });
  }

  /** Attendance register: one row per person per day in the range. */
  @Get('report')
  @RequirePermissions('attendance.view_team', 'attendance.view_all')
  report(@Auth() auth: AuthContext, @Query() q: ReportQuery) {
    this.checkPlan(auth);
    const from = q.from.slice(0, 10);
    const to = q.to.slice(0, 10);
    if (from > to) throw new BadRequestException('"From" is after "to"');
    if ((+asDate(to) - +asDate(from)) / 86_400_000 > 92) throw new BadRequestException('Pick at most three months');
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const ids = await this.visibleUserIds(tx, auth);
      if (q.userId && ids && !ids.includes(q.userId)) throw new ForbiddenException('Not in your team');
      const userWhere: Prisma.UserWhereInput = { ...(ids && { id: { in: ids } }), ...(q.userId && { id: q.userId }) };
      const [users, days, visits] = await Promise.all([
        tx.user.findMany({ where: { ...userWhere, status: 'ACTIVE' }, select: { id: true, name: true, email: true, createdAt: true }, orderBy: { name: 'asc' } }),
        tx.attendanceDay.findMany({
          where: { date: { gte: asDate(from), lte: asDate(to) }, user: userWhere },
          include: { location: { select: { name: true } } },
          orderBy: { date: 'asc' },
        }),
        tx.visit.groupBy({
          by: ['assignedToId'],
          where: { status: 'COMPLETED', checkInAt: { gte: this.localDay(auth.timezone, from).start, lt: this.localDay(auth.timezone, to).end }, assignedTo: userWhere },
          _count: true,
        }),
      ]);
      // People who left still show if they have days in the range.
      const missing = [...new Set(days.map((d) => d.userId))].filter((id) => !users.some((u) => u.id === id));
      const extra = missing.length ? await tx.user.findMany({ where: { id: { in: missing } }, select: { id: true, name: true, email: true, createdAt: true } }) : [];
      return {
        from, to,
        users: [...users, ...extra],
        days: days.map((d) => ({
          ...d,
          date: d.date.toISOString().slice(0, 10),
          hours: d.outAt ? Math.round(((+d.outAt - +d.inAt) / 3_600_000) * 10) / 10 : null,
          odometerKm: d.endOdometer != null && d.startOdometer != null ? d.endOdometer - d.startOdometer : null,
        })),
        visits: Object.fromEntries(visits.map((v) => [v.assignedToId, v._count])),
      };
    });
  }

  /** Live view for managers: where is everyone today. */
  @Get('live')
  @RequirePermissions('attendance.view_team', 'attendance.view_all')
  live(@Auth() auth: AuthContext) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const ids = await this.visibleUserIds(tx, auth);
      const { start, end } = todayRange(auth.timezone);
      const userWhere: Prisma.UserWhereInput = { status: 'ACTIVE', ...(ids && { id: { in: ids } }) };
      const [users, days, pings, visits] = await Promise.all([
        tx.user.findMany({
          where: userWhere, orderBy: { name: 'asc' },
          select: { id: true, name: true, phone: true, roles: { select: { role: { select: { name: true } } } }, regions: { select: { region: { select: { id: true, name: true } } } } },
        }),
        tx.attendanceDay.findMany({ where: { date: asDate(dayKey(auth.timezone, new Date())), user: userWhere } }),
        tx.locationPing.findMany({ where: { at: { gte: start, lt: end }, user: userWhere }, orderBy: { at: 'asc' }, select: { userId: true, at: true, lat: true, lng: true, accuracy: true } }),
        tx.visit.findMany({
          where: { assignedTo: userWhere, OR: [{ scheduledAt: { gte: start, lt: end } }, { status: 'CHECKED_IN' }], status: { not: 'CANCELLED' } },
          select: { assignedToId: true, status: true, lead: { select: { name: true } } },
        }),
      ]);
      return users.map((u) => {
        const day = days.find((d) => d.userId === u.id);
        const mine = pings.filter((p) => p.userId === u.id);
        const last = mine[mine.length - 1];
        const vs = visits.filter((v) => v.assignedToId === u.id);
        const current = vs.find((v) => v.status === 'CHECKED_IN');
        return {
          user: { id: u.id, name: u.name, phone: u.phone, role: u.roles.map((r) => r.role.name).join(', '), regions: u.regions.map((r) => r.region) },
          status: !day ? 'NOT_STARTED' : day.outAt ? 'DAY_ENDED' : current ? 'ON_VISIT' : 'ON_DUTY',
          inAt: day?.inAt ?? null,
          outAt: day?.outAt ?? null,
          late: day?.late ?? false,
          last: last ? { at: last.at, lat: last.lat, lng: last.lng } : null,
          km: day?.routeKm ?? (day ? routeKm(mine) : 0),
          visitsDone: vs.filter((v) => v.status === 'COMPLETED').length,
          visitsPlanned: vs.length,
          currentVisit: current?.lead.name ?? null,
        };
      });
    });
  }

  /** One person's path on a day, with their visit check-ins. */
  @Get('route')
  route(@Auth() auth: AuthContext, @Query() q: RouteQuery) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (q.userId !== auth.id) {
        if (!auth.permissions.has('attendance.view_team') && !auth.permissions.has('attendance.view_all')) throw new ForbiddenException('You can only see your own route');
        const ids = await this.visibleUserIds(tx, auth);
        if (ids && !ids.includes(q.userId)) throw new ForbiddenException('Not in your team');
      }
      const key = q.date?.slice(0, 10) ?? dayKey(auth.timezone, new Date());
      const range = this.localDay(auth.timezone, key);
      const [points, visits, day] = await Promise.all([
        tx.locationPing.findMany({ where: { userId: q.userId, at: { gte: range.start, lt: range.end } }, orderBy: { at: 'asc' }, select: { at: true, lat: true, lng: true, accuracy: true, kind: true } }),
        tx.visit.findMany({
          where: { assignedToId: q.userId, checkInAt: { gte: range.start, lt: range.end } },
          select: { id: true, purpose: true, status: true, checkInAt: true, checkOutAt: true, checkInLat: true, checkInLng: true, checkInDistance: true, outcome: true, lead: { select: { id: true, name: true, code: true } } },
          orderBy: { checkInAt: 'asc' },
        }),
        tx.attendanceDay.findFirst({ where: { userId: q.userId, date: asDate(key) } }),
      ]);
      return { date: key, points, visits, day, km: day?.routeKm ?? routeKm(points) };
    });
  }

  // ── Settings ──

  @Get('locations')
  locations(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) => tx.workLocation.findMany({ orderBy: { name: 'asc' } }));
  }

  @Post('locations')
  @RequirePermissions('attendance.settings')
  addLocation(@Auth() auth: AuthContext, @Body() dto: LocationDto) {
    return this.prisma.tenant(auth.companyId, (tx) =>
      tx.workLocation.create({ data: { companyId: auth.companyId, name: dto.name.trim(), kind: dto.kind ?? 'office', address: dto.address?.trim() || null, lat: dto.lat, lng: dto.lng, radius: dto.radius, active: dto.active ?? true } }),
    );
  }

  @Patch('locations/:id')
  @RequirePermissions('attendance.settings')
  editLocation(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LocationDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.workLocation.count({ where: { id } }))) throw new NotFoundException('Location not found');
      return tx.workLocation.update({ where: { id }, data: { name: dto.name.trim(), ...(dto.kind && { kind: dto.kind }), ...(dto.address !== undefined && { address: dto.address?.trim() || null }), lat: dto.lat, lng: dto.lng, radius: dto.radius, ...(dto.active !== undefined && { active: dto.active }) } });
    });
  }

  @Delete('locations/:id')
  @RequirePermissions('attendance.settings')
  removeLocation(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.workLocation.count({ where: { id } }))) throw new NotFoundException('Location not found');
      await tx.workLocation.delete({ where: { id } });
      return { ok: true };
    });
  }

  @Get('settings')
  async settings(@Auth() auth: AuthContext) {
    const c = await this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { lateAfter: true, fullDayHours: true, halfDayHours: true, autoCloseAt: true } });
    return { ...c, fullDayHours: Number(c.fullDayHours), halfDayHours: Number(c.halfDayHours), locationKinds: LOCATION_KINDS };
  }

  @Patch('settings')
  @RequirePermissions('attendance.settings')
  async saveSettings(@Auth() auth: AuthContext, @Body() dto: SettingsDto) {
    // companies is read-only for the tenant role, so this goes through the owner connection, scoped by id.
    const cur = await this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { fullDayHours: true, halfDayHours: true } });
    const full = dto.fullDayHours ?? Number(cur.fullDayHours), half = dto.halfDayHours ?? Number(cur.halfDayHours);
    if (half >= full) throw new BadRequestException('A half day must be fewer hours than a full day');
    const c = await this.prisma.admin.company.update({
      where: { id: auth.companyId },
      data: { lateAfter: dto.lateAfter, fullDayHours: full, halfDayHours: half, ...(dto.autoCloseAt !== undefined && { autoCloseAt: dto.autoCloseAt }) },
      select: { lateAfter: true, fullDayHours: true, halfDayHours: true, autoCloseAt: true },
    });
    return { ...c, fullDayHours: Number(c.fullDayHours), halfDayHours: Number(c.halfDayHours) };
  }

  // ── helpers ──

  private checkPlan(auth: AuthContext) {
    if (!auth.modules.includes('sales') && !auth.modules.includes('hr')) throw new ForbiddenException('Attendance is not on your plan');
  }

  private openDay(tx: Tx, auth: AuthContext) {
    return tx.attendanceDay.findFirst({ where: { userId: auth.id, outAt: null, date: asDate(dayKey(auth.timezone, new Date())) } });
  }

  private points(tx: Tx, userId: string, from: Date, to: Date) {
    return tx.locationPing.findMany({ where: { userId, at: { gte: from, lte: to } }, orderBy: { at: 'asc' }, select: { lat: true, lng: true, accuracy: true } });
  }

  /** null = everyone (view_all); otherwise the people in my teams and reporting to me. */
  private async visibleUserIds(tx: Tx, auth: AuthContext): Promise<string[] | null> {
    if (auth.permissions.has('attendance.view_all')) return null;
    return teamUserIds(tx, auth.id);
  }

  /** Start and end of a company-local calendar day given as YYYY-MM-DD. */
  private localDay(tz: string, key: string) {
    // Noon UTC of that date is inside the local day for every zone between UTC-12 and UTC+12.
    return todayRange(tz, new Date(`${key}T12:00:00Z`));
  }
}
