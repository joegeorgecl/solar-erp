import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { dayKey, dayStart } from '../common/dates';
import { routeKm } from '../common/geo';
import { notify, usersWithPermission } from '../common/notify';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { teamUserIds } from '../sales/scope';
import { addDaysKey, asDate, autoCloseDays, dayPart, daysBetween, hhmmOf, isLate, KIND_LABEL, keyOf, localTime, minutesOf, payPeriod, TIME, weekday } from './hr';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const KINDS = ['MISSED_DAY', 'FIELD_DUTY', 'MISSED_OUT', 'WRONG_TIMES'] as const;
type Kind = (typeof KINDS)[number];

class CalendarDto {
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weeklyOffs?: number[];
  @IsOptional() @IsInt() @Min(1) @Max(28) payPeriodStart?: number;
}

class HolidayDto {
  @IsDateString() date: string;
  @IsString() @MinLength(2) @MaxLength(80) name: string;
}

class RangeQuery {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @Matches(/^-?\d{1,3}$/) offset?: string; // pay periods back (-1) or forward from the current one
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) departmentId?: string;
}

class DailyQuery {
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) departmentId?: string;
}

class CorrectionDto {
  @IsDateString() date: string;
  @IsIn(KINDS) kind: Kind;
  @nullable() @Matches(TIME, { message: 'Use a time like 09:30' }) inTime?: string | null;
  @nullable() @Matches(TIME, { message: 'Use a time like 18:00' }) outTime?: string | null;
  @IsString() @MinLength(5, { message: 'Say why in a few words' }) @MaxLength(500) reason: string;
}

class ListQuery {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED']) status?: string;
  @IsOptional() @IsUUID() userId?: string;
}

class DecideDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/**
 * The HR side of attendance: holidays, weekly offs and the pay period, the daily view,
 * the pay-period report and corrections. Comes with Sales or HR, like attendance itself.
 */
@Controller('attendance')
export class AttendanceHrController {
  constructor(private prisma: PrismaService) {}

  // ── Calendar: weekly offs, pay period, holidays ──

  @Get('calendar')
  async calendar(@Auth() auth: AuthContext, @Query('year') year?: string) {
    this.checkPlan(auth);
    const y = /^\d{4}$/.test(year ?? '') ? Number(year) : Number(dayKey(auth.timezone, new Date()).slice(0, 4));
    const c = await this.company(auth);
    const today = dayKey(auth.timezone, new Date());
    const holidays = await this.prisma.tenant(auth.companyId, (tx) =>
      tx.holiday.findMany({ where: { date: { gte: asDate(`${y}-01-01`), lte: asDate(`${y}-12-31`) } }, orderBy: { date: 'asc' } }),
    );
    return {
      year: y,
      weeklyOffs: c.weeklyOffs,
      payPeriodStart: c.payPeriodStart,
      currentPeriod: payPeriod(c.payPeriodStart, today),
      holidays: holidays.map((h) => ({ id: h.id, name: h.name, date: keyOf(h.date) })),
      can: { edit: auth.permissions.has('attendance.settings') },
    };
  }

  @Patch('calendar')
  @RequirePermissions('attendance.settings')
  async saveCalendar(@Auth() auth: AuthContext, @Body() dto: CalendarDto) {
    this.checkPlan(auth);
    if (dto.weeklyOffs && new Set(dto.weeklyOffs).size !== dto.weeklyOffs.length) throw new BadRequestException('A day is listed twice');
    // companies is read-only for the tenant role, so this goes through the owner connection, scoped by id.
    return this.prisma.admin.company.update({
      where: { id: auth.companyId },
      data: { ...(dto.weeklyOffs && { weeklyOffs: [...dto.weeklyOffs].sort() }), ...(dto.payPeriodStart && { payPeriodStart: dto.payPeriodStart }) },
      select: { weeklyOffs: true, payPeriodStart: true },
    });
  }

  @Post('holidays')
  @RequirePermissions('attendance.settings')
  addHoliday(@Auth() auth: AuthContext, @Body() dto: HolidayDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const date = asDate(dto.date.slice(0, 10));
      const clash = await tx.holiday.findFirst({ where: { date } });
      if (clash) throw new BadRequestException(`${clash.name} is already on that day`);
      return tx.holiday.create({ data: { companyId: auth.companyId, date, name: dto.name.trim() } });
    });
  }

  @Patch('holidays/:id')
  @RequirePermissions('attendance.settings')
  editHoliday(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HolidayDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.holiday.count({ where: { id } }))) throw new NotFoundException('Holiday not found');
      const date = asDate(dto.date.slice(0, 10));
      const clash = await tx.holiday.findFirst({ where: { date, id: { not: id } } });
      if (clash) throw new BadRequestException(`${clash.name} is already on that day`);
      return tx.holiday.update({ where: { id }, data: { date, name: dto.name.trim() } });
    });
  }

  @Delete('holidays/:id')
  @RequirePermissions('attendance.settings')
  removeHoliday(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.holiday.count({ where: { id } }))) throw new NotFoundException('Holiday not found');
      await tx.holiday.delete({ where: { id } });
      return { ok: true };
    });
  }

  // ── Daily view ──

  /** Everyone I can see on one day: present, late, still working, not in, absent, holiday or day off. */
  @Get('daily')
  @RequirePermissions('attendance.view_team', 'attendance.view_all')
  daily(@Auth() auth: AuthContext, @Query() q: DailyQuery) {
    this.checkPlan(auth);
    const today = dayKey(auth.timezone, new Date());
    const date = q.date?.slice(0, 10) ?? today;
    if (date > today) throw new BadRequestException('Pick today or an earlier day');
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.company(auth);
      await autoCloseDays(tx, auth.timezone, c.autoCloseAt);
      const full = Number(c.fullDayHours), half = Number(c.halfDayHours);
      const userWhere = await this.userWhere(tx, auth, q.departmentId);
      const start = dayStart(auth.timezone, date);
      const end = dayStart(auth.timezone, addDaysKey(date, 1));
      const [users, days, holiday, visits, pending] = await Promise.all([
        tx.user.findMany({ where: { ...userWhere, status: 'ACTIVE' }, select: this.userSelect, orderBy: { name: 'asc' } }),
        tx.attendanceDay.findMany({ where: { date: asDate(date), user: userWhere }, include: { location: { select: { name: true } } } }),
        tx.holiday.findFirst({ where: { date: asDate(date) } }),
        tx.visit.groupBy({ by: ['assignedToId'], where: { status: 'COMPLETED', checkInAt: { gte: start, lt: end }, assignedTo: userWhere }, _count: true }),
        tx.attendanceCorrection.groupBy({ by: ['userId'], where: { status: 'PENDING', date: asDate(date), user: userWhere }, _count: true }),
      ]);
      // People who have since left still show on days they worked.
      const missing = days.map((d) => d.userId).filter((id) => !users.some((u) => u.id === id));
      const extra = missing.length ? await tx.user.findMany({ where: { id: { in: missing } }, select: this.userSelect }) : [];
      const off = c.weeklyOffs.includes(weekday(date));
      const rows = [...users, ...extra]
        .filter((u) => days.some((d) => d.userId === u.id) || this.joinedKey(u, auth.timezone) <= date)
        .map((u) => {
          const d = days.find((x) => x.userId === u.id);
          const status = d
            ? (d.outAt ? 'PRESENT' : date === today ? 'WORKING' : 'MISSED_OUT')
            : holiday ? 'HOLIDAY' : off ? 'OFF' : date === today ? 'NOT_IN' : 'ABSENT';
          return {
            user: this.person(u),
            status,
            late: d?.late ?? false,
            inAt: d?.inAt ?? null,
            outAt: d?.outAt ?? null,
            minutes: d?.outAt ? Math.round((+d.outAt - +d.inAt) / 60_000) : null,
            part: dayPart(d?.outAt ? Math.round((+d.outAt - +d.inAt) / 60_000) : null, full, half),
            via: d ? (d.fieldDuty ? 'Field duty' : d.location?.name ?? (d.inLat != null ? 'Field' : '—')) : null,
            regularized: d?.regularized ?? false,
            km: d?.routeKm ?? null,
            visits: visits.find((v) => v.assignedToId === u.id)?._count ?? 0,
            note: d?.note ?? null,
            pendingCorrections: pending.find((p) => p.userId === u.id)?._count ?? 0,
          };
        });
      const count = (s: string) => rows.filter((r) => r.status === s).length;
      return {
        date, today, holiday: holiday?.name ?? null, weeklyOff: off, policy: { fullDayHours: full, halfDayHours: half },
        counts: {
          all: rows.length,
          present: rows.filter((r) => ['PRESENT', 'WORKING', 'MISSED_OUT'].includes(r.status)).length,
          late: rows.filter((r) => r.late).length,
          halfDay: rows.filter((r) => r.part === 'half').length,
          short: rows.filter((r) => r.part === 'short').length,
          working: count('WORKING'),
          notIn: count('NOT_IN') + count('ABSENT'),
        },
        rows,
      };
    });
  }

  // ── Pay-period report ──

  /** One line per person for a pay period (or any range up to three months). */
  @Get('period')
  @RequirePermissions('attendance.view_team', 'attendance.view_all')
  period(@Auth() auth: AuthContext, @Query() q: RangeQuery) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.company(auth);
      await autoCloseDays(tx, auth.timezone, c.autoCloseAt);
      const full = Number(c.fullDayHours), half = Number(c.halfDayHours);
      const today = dayKey(auth.timezone, new Date());
      let { from, to } = payPeriod(c.payPeriodStart, today, Number(q.offset ?? 0));
      if (q.from || q.to) {
        if (!q.from || !q.to) throw new BadRequestException('Give both "from" and "to"');
        from = q.from.slice(0, 10);
        to = q.to.slice(0, 10);
      }
      if (from > to) throw new BadRequestException('"From" is after "to"');
      if (daysBetween(from, to).length > 93) throw new BadRequestException('Pick at most three months');

      const userWhere = await this.userWhere(tx, auth, q.departmentId);
      const start = dayStart(auth.timezone, from);
      const end = dayStart(auth.timezone, addDaysKey(to, 1));
      const [users, days, holidays, visits, pending] = await Promise.all([
        tx.user.findMany({ where: { ...userWhere, status: 'ACTIVE' }, select: this.userSelect, orderBy: { name: 'asc' } }),
        tx.attendanceDay.findMany({ where: { date: { gte: asDate(from), lte: asDate(to) }, user: userWhere } }),
        tx.holiday.findMany({ where: { date: { gte: asDate(from), lte: asDate(to) } } }),
        tx.visit.groupBy({ by: ['assignedToId'], where: { status: 'COMPLETED', checkInAt: { gte: start, lt: end }, assignedTo: userWhere }, _count: true }),
        tx.attendanceCorrection.groupBy({ by: ['userId'], where: { status: 'PENDING', date: { gte: asDate(from), lte: asDate(to) }, user: userWhere }, _count: true }),
      ]);
      const missing = [...new Set(days.map((d) => d.userId))].filter((id) => !users.some((u) => u.id === id));
      const extra = missing.length ? await tx.user.findMany({ where: { id: { in: missing } }, select: this.userSelect }) : [];
      const holidayKeys = new Set(holidays.map((h) => keyOf(h.date)));
      const lastDay = to < today ? to : today; // nothing is counted for days still to come

      const rows = [...users, ...extra].map((u) => {
        const mine = days.filter((d) => d.userId === u.id);
        const byKey = new Map(mine.map((d) => [keyOf(d.date), d]));
        const first = [from, this.joinedKey(u, auth.timezone)].sort()[1];
        let workingDays = 0, absent = 0, hol = 0, offs = 0, workedOff = 0;
        for (const k of first <= lastDay ? daysBetween(first, lastDay) : []) {
          const isHol = holidayKeys.has(k);
          const isOff = !isHol && c.weeklyOffs.includes(weekday(k));
          if (isHol) hol++;
          else if (isOff) offs++;
          else workingDays++;
          if (byKey.has(k)) { if (isHol || isOff) workedOff++; }
          else if (!isHol && !isOff && k < today) absent++; // today isn't an absence until it's over
        }
        const closed = mine.filter((d) => d.outAt);
        const parts = closed.map((d) => dayPart(Math.round((+d.outAt! - +d.inAt) / 60_000), full, half));
        const halfDays = parts.filter((p) => p === 'half').length, shortDays = parts.filter((p) => p === 'short').length;
        return {
          user: this.person(u),
          workingDays,
          attended: mine.length,
          late: mine.filter((d) => d.late).length,
          halfDays,
          shortDays,
          // Days worked for pay: full days, half days at half, and days left open (until corrected); short days count for nothing.
          paidDays: parts.filter((p) => p === 'full').length + halfDays / 2 + mine.filter((d) => !d.outAt && keyOf(d.date) < today).length,
          absent,
          missedOut: mine.filter((d) => !d.outAt && keyOf(d.date) < today).length,
          regularized: mine.filter((d) => d.regularized).length,
          holidays: hol,
          weeklyOffs: offs,
          workedOff,
          minutes: closed.reduce((a, d) => a + Math.round((+d.outAt! - +d.inAt) / 60_000), 0),
          visits: visits.find((v) => v.assignedToId === u.id)?._count ?? 0,
          km: Math.round(mine.reduce((a, d) => a + (d.routeKm ?? 0), 0) * 10) / 10,
          pendingCorrections: pending.find((p) => p.userId === u.id)?._count ?? 0,
        };
      });
      return { from, to, today, payPeriodStart: c.payPeriodStart, isPayPeriod: !q.from, offset: Number(q.offset ?? 0), policy: { fullDayHours: full, halfDayHours: half }, rows };
    });
  }

  // ── Corrections ──

  /** My own requests, newest first. */
  @Get('corrections/mine')
  mine(@Auth() auth: AuthContext) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.attendanceCorrection.findMany({
        where: { userId: auth.id }, orderBy: { createdAt: 'desc' }, take: 30,
        include: { decidedBy: { select: { name: true } } },
      });
      return rows.map((r) => this.shape(r, auth.timezone));
    });
  }

  /** What one of my days looks like, to fill in the request form. */
  @Get('corrections/day')
  myDay(@Auth() auth: AuthContext, @Query('date') date: string) {
    this.checkPlan(auth);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new BadRequestException('Pick a day');
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const d = await tx.attendanceDay.findFirst({ where: { userId: auth.id, date: asDate(date) } });
      return { date, day: d ? { inTime: hhmmOf(auth.timezone, d.inAt), outTime: d.outAt ? hhmmOf(auth.timezone, d.outAt) : null, regularized: d.regularized } : null };
    });
  }

  @Post('corrections')
  ask(@Auth() auth: AuthContext, @Body() dto: CorrectionDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.company(auth);
      const today = dayKey(auth.timezone, new Date());
      const date = dto.date.slice(0, 10);
      if (date > today) throw new BadRequestException("You can't correct a day that hasn't happened");
      const earliest = payPeriod(c.payPeriodStart, today, -1).from;
      if (date < earliest) throw new BadRequestException('Only days in this pay period or the last one can be corrected');
      if (await tx.attendanceCorrection.count({ where: { userId: auth.id, date: asDate(date), status: 'PENDING' } })) {
        throw new BadRequestException('You already have a request waiting for that day');
      }
      const day = await tx.attendanceDay.findFirst({ where: { userId: auth.id, date: asDate(date) } });
      const inTime = dto.inTime || null;
      const outTime = dto.outTime || null;
      this.checkRequest(dto.kind, day, date, today, inTime, outTime, auth.timezone);

      const row = await tx.attendanceCorrection.create({
        data: {
          companyId: auth.companyId, userId: auth.id, date: asDate(date), kind: dto.kind,
          inTime: dto.kind === 'MISSED_OUT' ? null : inTime, outTime,
          recordedIn: day?.inAt ?? null, recordedOut: day?.outAt ?? null, reason: dto.reason.trim(),
        },
      });
      const me = await tx.user.findUniqueOrThrow({ where: { id: auth.id }, select: { name: true } });
      await notify(tx, auth.companyId, auth.id, await this.approversFor(tx, auth.id), {
        kind: 'correction_requested',
        title: `${me.name} asked to correct ${this.dayText(date)}`,
        body: `${KIND_LABEL[dto.kind]}: ${dto.reason.trim()}`,
        link: '/attendance/corrections',
      });
      return row;
    });
  }

  @Post('corrections/:id/withdraw')
  withdraw(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.attendanceCorrection.findFirst({ where: { id, userId: auth.id } });
      if (!r) throw new NotFoundException('Request not found');
      const done = await tx.attendanceCorrection.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'WITHDRAWN', decidedAt: new Date() } });
      if (!done.count) throw new BadRequestException('This request has already been decided');
      return { ok: true };
    });
  }

  /** Requests from the people whose attendance I see. */
  @Get('corrections')
  @RequirePermissions('attendance.approve')
  list(@Auth() auth: AuthContext, @Query() q: ListQuery) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const ids = await this.visibleIds(tx, auth);
      const base: Prisma.AttendanceCorrectionWhereInput = { ...(ids && { userId: { in: ids } }), ...(q.userId && { userId: q.userId }) };
      if (q.userId && ids && !ids.includes(q.userId)) throw new ForbiddenException('Not in your team');
      const status = (q.status ?? 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED';
      const [rows, counts] = await Promise.all([
        tx.attendanceCorrection.findMany({
          where: { ...base, status }, orderBy: status === 'PENDING' ? { createdAt: 'asc' } : { decidedAt: 'desc' }, take: 300,
          include: { user: { select: { id: true, name: true, employeeCode: true } }, decidedBy: { select: { name: true } } },
        }),
        tx.attendanceCorrection.groupBy({ by: ['status'], where: base, _count: true }),
      ]);
      return {
        status,
        counts: Object.fromEntries(['PENDING', 'APPROVED', 'REJECTED'].map((s) => [s, counts.find((x) => x.status === s)?._count ?? 0])),
        rows: rows.map((r) => ({ ...this.shape(r, auth.timezone), user: r.user, mine: r.userId === auth.id })),
      };
    });
  }

  @Post('corrections/:id/approve')
  @RequirePermissions('attendance.approve')
  approve(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    this.checkPlan(auth);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await this.decidable(tx, auth, id);
      const key = keyOf(r.date);
      const today = dayKey(auth.timezone, new Date());
      const day = await tx.attendanceDay.findFirst({ where: { userId: r.userId, date: r.date } });
      // The day may have changed since the request was made: check again against what is there now.
      this.checkRequest(r.kind, day, key, today, r.inTime, r.outTime, auth.timezone, true);
      const c = await this.company(auth);
      const tz = auth.timezone;

      if (r.kind === 'MISSED_DAY' || r.kind === 'FIELD_DUTY') {
        const inAt = localTime(tz, key, r.inTime!);
        await tx.attendanceDay.create({
          data: {
            companyId: auth.companyId, userId: r.userId, date: r.date, inAt, outAt: localTime(tz, key, r.outTime!),
            late: isLate(c.lateAfter, tz, inAt), regularized: true, fieldDuty: r.kind === 'FIELD_DUTY', note: r.reason,
          },
        });
      } else {
        const inAt = r.inTime ? localTime(tz, key, r.inTime) : day!.inAt;
        const outAt = r.outTime ? localTime(tz, key, r.outTime) : day!.outAt;
        let km = day!.routeKm;
        if (outAt && (!day!.outAt || +outAt !== +day!.outAt || +inAt !== +day!.inAt)) {
          const pts = await tx.locationPing.findMany({ where: { userId: r.userId, at: { gte: inAt, lte: outAt } }, orderBy: { at: 'asc' }, select: { lat: true, lng: true, accuracy: true } });
          km = routeKm(pts);
        }
        await tx.attendanceDay.update({ where: { id: day!.id }, data: { inAt, outAt, late: isLate(c.lateAfter, tz, inAt), regularized: true, routeKm: km } });
      }
      await this.settle(tx, id, 'APPROVED', auth.id, dto.note);
      await notify(tx, auth.companyId, auth.id, [r.userId], {
        kind: 'correction_decided', title: `Your correction for ${this.dayText(key)} was approved`, body: dto.note?.trim() || null, link: '/my-day',
      });
      return { ok: true };
    });
  }

  @Post('corrections/:id/reject')
  @RequirePermissions('attendance.approve')
  reject(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    this.checkPlan(auth);
    if ((dto.note?.trim().length ?? 0) < 3) throw new BadRequestException('Say why it is rejected');
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await this.decidable(tx, auth, id);
      await this.settle(tx, id, 'REJECTED', auth.id, dto.note);
      await notify(tx, auth.companyId, auth.id, [r.userId], {
        kind: 'correction_decided', title: `Your correction for ${this.dayText(keyOf(r.date))} was rejected`, body: dto.note!.trim(), link: '/my-day',
      });
      return { ok: true };
    });
  }

  // ── helpers ──

  private userSelect = {
    id: true, name: true, employeeCode: true, createdAt: true, joinedOn: true,
    department: { select: { id: true, name: true } },
    roles: { select: { role: { select: { name: true } } } },
  } satisfies Prisma.UserSelect;

  private person(u: Prisma.UserGetPayload<{ select: AttendanceHrController['userSelect'] }>) {
    return { id: u.id, name: u.name, code: u.employeeCode, department: u.department, role: u.roles.map((r) => r.role.name).join(', ') };
  }

  /** The first day someone is expected at work: their joining date, or the day they were added. */
  private joinedKey(u: { joinedOn: Date | null; createdAt: Date }, tz: string) {
    return u.joinedOn ? keyOf(u.joinedOn) : dayKey(tz, u.createdAt);
  }

  private checkPlan(auth: AuthContext) {
    if (!auth.modules.includes('sales') && !auth.modules.includes('hr')) throw new ForbiddenException('Attendance is not on your plan');
  }

  private company(auth: AuthContext) {
    return this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { weeklyOffs: true, payPeriodStart: true, lateAfter: true, fullDayHours: true, halfDayHours: true, autoCloseAt: true } });
  }

  /** null = everyone (view_all); otherwise the people in my teams and reporting to me. */
  private async visibleIds(tx: Tx, auth: AuthContext): Promise<string[] | null> {
    if (auth.permissions.has('attendance.view_all')) return null;
    return teamUserIds(tx, auth.id);
  }

  private async userWhere(tx: Tx, auth: AuthContext, departmentId?: string): Promise<Prisma.UserWhereInput> {
    const ids = await this.visibleIds(tx, auth);
    // Departments belong to HR; without it the filter is ignored.
    const dep = departmentId && auth.modules.includes('hr') ? { departmentId: departmentId === 'none' ? null : departmentId } : {};
    return { ...(ids && { id: { in: ids } }), ...dep };
  }

  /** Who is told about a new request: the person's manager and team leaders who may approve; failing that, approvers who see everyone. */
  private async approversFor(tx: Tx, userId: string) {
    const approvers = new Set(await usersWithPermission(tx, 'attendance.approve'));
    const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { managerId: true, teams: { select: { team: { select: { leaderId: true } } } } } });
    const near = [u.managerId, ...u.teams.map((t) => t.team.leaderId)].filter((x): x is string => !!x && approvers.has(x) && x !== userId);
    if (near.length) return near;
    const all = new Set(await usersWithPermission(tx, 'attendance.view_all'));
    return [...approvers].filter((id) => all.has(id) && id !== userId);
  }

  /** Is this request sensible for the day as it stands? */
  private checkRequest(
    kind: Kind, day: { inAt: Date; outAt: Date | null } | null, date: string, today: string,
    inTime: string | null, outTime: string | null, tz: string, deciding = false,
  ) {
    const who = deciding ? 'They' : 'You';
    if (kind === 'MISSED_DAY' || kind === 'FIELD_DUTY') {
      if (day) throw new BadRequestException(`${who} already have a record for that day. Ask to fix its times instead.`);
      if (!inTime || !outTime) throw new BadRequestException('Give the start and end times');
      if (minutesOf(inTime) >= minutesOf(outTime)) throw new BadRequestException('The end time must be after the start time');
      if (date === today && localTime(tz, date, outTime) > new Date()) throw new BadRequestException("The end time hasn't come yet");
    } else if (kind === 'MISSED_OUT') {
      if (!day) throw new BadRequestException(`${who} have no record for that day. Ask for a missed day instead.`);
      if (day.outAt) throw new BadRequestException('That day was ended. Ask to fix its times instead.');
      if (date === today) throw new BadRequestException('End today from My day');
      if (!outTime) throw new BadRequestException('Give the time the day ended');
      if (minutesOf(outTime) <= minutesOf(hhmmOf(tz, day.inAt))) throw new BadRequestException(`The end time must be after the start (${hhmmOf(tz, day.inAt)})`);
    } else {
      if (!day) throw new BadRequestException(`${who} have no record for that day. Ask for a missed day instead.`);
      if (!inTime && !outTime) throw new BadRequestException('Give the right start time, end time or both');
      const i = inTime ?? hhmmOf(tz, day.inAt);
      const o = outTime ?? (day.outAt ? hhmmOf(tz, day.outAt) : null);
      if (o && minutesOf(i) >= minutesOf(o)) throw new BadRequestException('The end time must be after the start time');
      if (date === today && o && localTime(tz, date, o) > new Date()) throw new BadRequestException("The end time hasn't come yet");
    }
  }

  private async decidable(tx: Tx, auth: AuthContext, id: string) {
    const r = await tx.attendanceCorrection.findFirst({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    const ids = await this.visibleIds(tx, auth);
    if (ids && !ids.includes(r.userId)) throw new NotFoundException('Request not found');
    if (r.userId === auth.id) throw new ForbiddenException('Someone else has to decide your own request');
    if (r.status !== 'PENDING') throw new BadRequestException('This request has already been decided');
    return r;
  }

  private async settle(tx: Tx, id: string, status: 'APPROVED' | 'REJECTED', by: string, note?: string) {
    const done = await tx.attendanceCorrection.updateMany({
      where: { id, status: 'PENDING' },
      data: { status, decidedById: by, decidedAt: new Date(), decisionNote: note?.trim() || null },
    });
    if (!done.count) throw new BadRequestException('This request has already been decided');
  }

  private shape(r: Prisma.AttendanceCorrectionGetPayload<{ include: { decidedBy: { select: { name: true } } } }>, tz: string) {
    return {
      id: r.id, date: keyOf(r.date), kind: r.kind, inTime: r.inTime, outTime: r.outTime,
      recordedIn: r.recordedIn ? hhmmOf(tz, r.recordedIn) : null, recordedOut: r.recordedOut ? hhmmOf(tz, r.recordedOut) : null,
      reason: r.reason, status: r.status, decidedBy: r.decidedBy?.name ?? null, decidedAt: r.decidedAt, decisionNote: r.decisionNote, createdAt: r.createdAt,
    };
  }

  private dayText(key: string) {
    return asDate(key).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  }
}

