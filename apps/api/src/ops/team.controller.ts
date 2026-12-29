import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { dayKey } from '../common/dates';
import { plain } from '../common/decimal';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { createProject, event } from './workflow';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const STAFF_KINDS = ['Helper', 'Technician', 'Electrician', 'Welder', 'Driver', 'Office assistant', 'Subcontractor', 'Other'];

class RangeQuery {
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
}

class GradeDto {
  @IsOptional() @nullable() @IsString() @MaxLength(30) grade?: string | null;
}

class StaffDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsOptional() @nullable() @Matches(/^[0-9+ -]{10,15}$/, { message: 'Phone should be 10 to 15 digits' }) phone?: string | null;
  @IsIn(STAFF_KINDS) kind: string;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000) dailyRate?: number | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

class ImportRowDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsString() @MaxLength(20) phone: string; // checked per row, so one bad phone does not stop the file
  @IsOptional() @nullable() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) systemType?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) capacityKw?: number | null;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) value: number;
  @IsOptional() @nullable() @Matches(DATE) startDate?: string | null;
  @IsOptional() @nullable() @Matches(/^\d{6,20}$/, { message: 'Consumer number is 6 to 20 digits' }) consumerNumber?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(120) manager?: string | null; // a user's name or email
  @IsOptional() @IsArray() @ArrayMaxSize(60) @IsString({ each: true }) doneSteps?: string[]; // step names (or keys) already finished
}

class ImportDto {
  @IsOptional() @nullable() @IsUUID() templateId?: string | null;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ImportRowDto) rows: ImportRowDto[];
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

/** Operations team: KPIs per person and per project manager, staff grades, the field staff directory and project import. */
@RequireModule('operations')
@Controller('ops')
export class TeamController {
  constructor(private prisma: PrismaService) {}

  /**
   * Step KPIs for a period: for each person, steps finished, how many by their due date, average days late,
   * and what is open or overdue now. For each project manager, the same over their projects' steps.
   */
  @Get('team')
  @RequirePermissions('ops.reports', 'projects.manage')
  team(@Auth() auth: AuthContext, @Query() q: RangeQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const tz = auth.timezone;
      for (const d of [q.from, q.to]) if (d && Number.isNaN(new Date(d + 'T00:00:00Z').getTime())) throw new BadRequestException(`${d} is not a date`);
      if (q.from && q.to && q.from > q.to) throw new BadRequestException('The start is after the end');
      const todayK = dayKey(tz, new Date());
      const to = q.to ?? todayK;
      const from = q.from ?? new Date(new Date(to + 'T00:00:00Z').getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
      const [users, done, open, projects] = await Promise.all([
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, grade: true, roles: { select: { role: { select: { name: true } } } } }, orderBy: { name: 'asc' } }),
        tx.projectStep.findMany({
          where: { status: 'DONE', doneAt: { gte: new Date(from + 'T00:00:00Z'), lt: new Date(new Date(to + 'T00:00:00Z').getTime() + 2 * 86_400_000) } },
          select: { ownerId: true, doneById: true, dueDate: true, doneAt: true, track: true, project: { select: { managerId: true } } },
        }),
        tx.projectStep.findMany({ where: { status: 'PENDING', project: { status: 'ACTIVE' } }, select: { ownerId: true, dueDate: true, project: { select: { managerId: true } } } }),
        tx.project.groupBy({ by: ['managerId', 'status'], _count: true }),
      ]);
      // Steps done in the period, counted against whoever the step was given to (or who did it).
      const inRange = done.filter((s) => { const k = dayKey(tz, s.doneAt!); return k >= from && k <= to; });
      const score = (rows: typeof inRange) => {
        const timed = rows.filter((s) => s.dueDate);
        const late = timed.filter((s) => dayKey(tz, s.doneAt!) > s.dueDate!.toISOString().slice(0, 10));
        const lateDays = late.map((s) => Math.round((new Date(dayKey(tz, s.doneAt!) + 'T00:00:00Z').getTime() - s.dueDate!.getTime()) / 86_400_000));
        return {
          done: rows.length, onTime: timed.length - late.length, late: late.length,
          onTimePct: timed.length ? Math.round(((timed.length - late.length) / timed.length) * 100) : null,
          avgDaysLate: lateDays.length ? Math.round((lateDays.reduce((a, b) => a + b, 0) / lateDays.length) * 10) / 10 : 0,
        };
      };
      const openFor = (rows: typeof open) => ({ open: rows.length, overdue: rows.filter((s) => s.dueDate && s.dueDate.toISOString().slice(0, 10) < todayK).length });
      const people = users.map((u) => ({
        id: u.id, name: u.name, grade: u.grade, roles: u.roles.map((r) => r.role.name),
        ...score(inRange.filter((s) => (s.ownerId ?? s.doneById) === u.id)),
        ...openFor(open.filter((s) => s.ownerId === u.id)),
      })).filter((p) => p.done || p.open);
      const managers = users.map((u) => {
        const mine = projects.filter((p) => p.managerId === u.id);
        const count = (st: string) => mine.find((p) => p.status === st)?._count ?? 0;
        return {
          id: u.id, name: u.name, grade: u.grade, active: count('ACTIVE'), onHold: count('ON_HOLD'), completed: count('COMPLETED'),
          ...score(inRange.filter((s) => s.project.managerId === u.id)),
          ...openFor(open.filter((s) => s.project.managerId === u.id)),
        };
      }).filter((m) => m.active || m.onHold || m.completed);
      return { from, to, people, managers, overall: score(inRange), canGrade: auth.permissions.has('staff.manage') };
    });
  }

  @Patch('team/:userId/grade')
  @RequirePermissions('staff.manage')
  grade(@Auth() auth: AuthContext, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: GradeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.user.findUnique({ where: { id: userId } }))) throw new NotFoundException('User not found');
      const u = await tx.user.update({ where: { id: userId }, data: { grade: dto.grade?.trim() || null }, select: { id: true, grade: true } });
      return u;
    });
  }

  // ── Field staff: people who work on sites but do not log in ──

  @Get('field-staff')
  @RequirePermissions('staff.manage', 'projects.manage', 'ops.reports')
  staff(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const [items, regions] = await Promise.all([
        tx.fieldStaff.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], include: { region: { select: { id: true, name: true } } } }),
        tx.region.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      ]);
      return plain({ items, regions, kinds: STAFF_KINDS, canManage: auth.permissions.has('staff.manage') });
    });
  }

  @Post('field-staff')
  @RequirePermissions('staff.manage')
  addStaff(@Auth() auth: AuthContext, @Body() dto: StaffDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRegion(tx, dto.regionId);
      return plain(await tx.fieldStaff.create({ data: { companyId: auth.companyId, ...this.staffData(dto), active: true } }));
    });
  }

  @Patch('field-staff/:id')
  @RequirePermissions('staff.manage')
  editStaff(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StaffDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.fieldStaff.findUnique({ where: { id } }))) throw new NotFoundException('Not found');
      await this.checkRegion(tx, dto.regionId);
      return plain(await tx.fieldStaff.update({ where: { id }, data: { ...this.staffData(dto), active: dto.active } }));
    });
  }

  // ── Import projects already under way ──

  /**
   * Brings in projects that started before the ERP: each row becomes a project on the template,
   * with the steps it has already finished ticked. dryRun checks every row and creates nothing.
   */
  @Post('projects/import')
  @RequirePermissions('projects.manage')
  import(@Auth() auth: AuthContext, @Body() dto: ImportDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = dto.templateId ? await tx.workflowTemplate.findFirst({ where: { id: dto.templateId, active: true } }) : await tx.workflowTemplate.findFirst({ where: { isDefault: true } });
      if (!t) throw new BadRequestException('Pick an active workflow');
      const steps = t.steps as unknown as { key: string; name: string }[];
      const users = await tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, email: true } });
      const phones = new Set((await tx.project.findMany({ where: { status: { not: 'CANCELLED' } }, select: { phone: true } })).map((p) => p.phone.replace(/\D/g, '').slice(-10)));
      const problems: { row: number; message: string }[] = [];
      const ready: { row: ImportRowDto; managerId: string | null; keys: string[] }[] = [];
      dto.rows.forEach((r, i) => {
        const n = i + 2; // spreadsheet row: 1 is the header
        const msgs: string[] = [];
        const phone = r.phone.replace(/\D/g, '').slice(-10);
        if (phone.length < 10) msgs.push('phone needs 10 digits');
        else if (phones.has(phone)) msgs.push('a project with this phone already exists');
        let managerId: string | null = null;
        if (r.manager?.trim()) {
          const m = users.find((u) => u.email.toLowerCase() === r.manager!.trim().toLowerCase() || u.name.toLowerCase() === r.manager!.trim().toLowerCase());
          if (!m) msgs.push(`no active user called "${r.manager}"`);
          else managerId = m.id;
        }
        const keys: string[] = [];
        for (const want of r.doneSteps ?? []) {
          const w = want.trim().toLowerCase();
          if (!w) continue;
          const s = steps.find((x) => x.name.toLowerCase() === w || x.key === w);
          if (!s) msgs.push(`no step "${want.trim()}" in ${t.name}`);
          else keys.push(s.key);
        }
        if (msgs.length) problems.push({ row: n, message: msgs.join('; ') });
        else { ready.push({ row: r, managerId, keys }); phones.add(phone); }
      });
      if (dto.dryRun || problems.length) return { created: 0, ready: ready.length, problems, template: t.name };
      const codes: string[] = [];
      for (const { row: r, managerId, keys } of ready) {
        const p = await createProject(tx, { companyId: auth.companyId, actorId: auth.id, tz: auth.timezone }, {
          templateId: t.id, name: r.name.trim(), phone: r.phone.trim(), address: r.address?.trim() || null, city: r.city?.trim() || null, district: r.district?.trim() || null,
          systemType: r.systemType?.trim() || null, capacityKw: r.capacityKw ?? null, value: r.value, startDate: r.startDate ?? null, consumerNumber: r.consumerNumber ?? null, managerId,
        });
        if (keys.length) {
          // Dated on their due day and done by nobody, so work from before the ERP does not count in anyone's KPIs.
          for (const st of await tx.projectStep.findMany({ where: { projectId: p.id, key: { in: keys } } })) {
            await tx.projectStep.update({ where: { id: st.id }, data: { status: 'DONE', doneAt: st.dueDate ?? p.startDate ?? new Date(), doneById: null, ownerId: null, note: 'Done before the ERP (imported)' } });
          }
        }
        await event(tx, auth.companyId, p.id, auth.id, `Imported${keys.length ? ` with ${keys.length} step${keys.length === 1 ? '' : 's'} already done` : ''}`);
        codes.push(p.code);
      }
      return { created: codes.length, codes, problems: [], template: t.name };
    });
  }

  private staffData(dto: StaffDto) {
    return { name: dto.name.trim(), phone: dto.phone?.trim() || null, kind: dto.kind, regionId: dto.regionId ?? null, dailyRate: dto.dailyRate ?? null, notes: dto.notes?.trim() || null };
  }

  private async checkRegion(tx: Tx, id: string | null | undefined) {
    if (id && !(await tx.region.findUnique({ where: { id } }))) throw new BadRequestException('Unknown region');
  }
}
