import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';
import { asDate, keyOf } from './hr';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class EmployeeDto {
  @IsOptional() @nullable() @IsString() @Matches(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,29}$/, { message: 'Use letters, numbers, - / _ . (up to 30)' }) employeeCode?: string | null;
  @IsOptional() @nullable() @IsUUID() departmentId?: string | null;
  @IsOptional() @nullable() @IsUUID() managerId?: string | null;
  @IsOptional() @nullable() @IsDateString() joinedOn?: string | null;
}

class DepartmentDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
}

class DepartmentEditDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class EmployeeQuery {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Matches(/^([0-9a-f-]{36}|none)$/) departmentId?: string;
  @IsOptional() @Matches(/^(1|0)$/) inactive?: string;
}

/** Employee records (code, department, reporting manager, joining date) and departments. Part of HR. */
@Controller('hr')
@RequireModule('hr')
export class EmployeesController {
  constructor(private prisma: PrismaService) {}

  @Get('employees')
  @RequirePermissions('users.view', 'employees.manage')
  list(@Auth() auth: AuthContext, @Query() q: EmployeeQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const text = q.q?.trim();
      const where: Prisma.UserWhereInput = {
        ...(q.inactive !== '1' && { status: 'ACTIVE' }),
        ...(q.departmentId && { departmentId: q.departmentId === 'none' ? null : q.departmentId }),
        ...(text && {
          OR: [
            { name: { contains: text, mode: 'insensitive' } }, { email: { contains: text, mode: 'insensitive' } },
            { phone: { contains: text } }, { employeeCode: { contains: text, mode: 'insensitive' } },
          ],
        }),
      };
      const users = await tx.user.findMany({
        where, orderBy: { name: 'asc' },
        select: {
          id: true, name: true, email: true, phone: true, status: true, employeeCode: true, joinedOn: true, createdAt: true,
          department: { select: { id: true, name: true } }, manager: { select: { id: true, name: true } },
          roles: { select: { role: { select: { name: true } } } }, regions: { select: { region: { select: { name: true } } } },
        },
      });
      return {
        can: { edit: auth.permissions.has('employees.manage') },
        rows: users.map((u) => ({
          ...u, joinedOn: u.joinedOn ? keyOf(u.joinedOn) : null,
          roles: u.roles.map((r) => r.role.name), regions: u.regions.map((r) => r.region.name),
        })),
      };
    });
  }

  @Patch('employees/:id')
  @RequirePermissions('employees.manage')
  edit(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EmployeeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.user.count({ where: { id } }))) throw new NotFoundException('Employee not found');
      const code = dto.employeeCode === undefined ? undefined : dto.employeeCode?.trim().toUpperCase() || null;
      if (code) {
        const taken = await tx.user.findFirst({ where: { employeeCode: code, id: { not: id } }, select: { name: true } });
        if (taken) throw new BadRequestException(`${code} is already ${taken.name}'s code`);
      }
      if (dto.departmentId && !(await tx.department.count({ where: { id: dto.departmentId } }))) throw new BadRequestException('Department not found');
      if (dto.managerId) {
        if (dto.managerId === id) throw new BadRequestException('Someone cannot report to themselves');
        // Walk up from the new manager: if we meet this person, the reporting line would go round in a circle.
        let at: string | null = dto.managerId;
        for (let hops = 0; at && hops < 50; hops++) {
          const m: { id: string; name: string; managerId: string | null } | null = await tx.user.findUnique({ where: { id: at }, select: { id: true, name: true, managerId: true } });
          if (!m) throw new BadRequestException('Manager not found');
          if (m.managerId === id) throw new BadRequestException(`${m.name} already reports to this person, directly or through others`);
          at = m.managerId;
        }
      }
      const u = await tx.user.update({
        where: { id },
        data: {
          employeeCode: code,
          departmentId: dto.departmentId,
          managerId: dto.managerId,
          joinedOn: dto.joinedOn === undefined ? undefined : dto.joinedOn ? asDate(dto.joinedOn.slice(0, 10)) : null,
        },
        select: { id: true, employeeCode: true, departmentId: true, managerId: true, joinedOn: true },
      });
      return { ...u, joinedOn: u.joinedOn ? keyOf(u.joinedOn) : null };
    });
  }

  @Get('departments')
  @RequirePermissions('users.view', 'employees.manage', 'attendance.view_team', 'attendance.view_all')
  departments(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const deps = await tx.department.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { users: { where: { status: 'ACTIVE' } } } } } });
      return deps.map((d) => ({ id: d.id, name: d.name, active: d.active, people: d._count.users }));
    });
  }

  @Post('departments')
  @RequirePermissions('employees.manage')
  addDepartment(@Auth() auth: AuthContext, @Body() dto: DepartmentDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const name = dto.name.trim();
      if (await tx.department.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) throw new BadRequestException(`${name} already exists`);
      return tx.department.create({ data: { companyId: auth.companyId, name } });
    });
  }

  @Patch('departments/:id')
  @RequirePermissions('employees.manage')
  editDepartment(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DepartmentEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.department.count({ where: { id } }))) throw new NotFoundException('Department not found');
      const name = dto.name?.trim();
      if (name && (await tx.department.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, id: { not: id } } }))) throw new BadRequestException(`${name} already exists`);
      return tx.department.update({ where: { id }, data: { ...(name && { name }), ...(dto.active !== undefined && { active: dto.active }) } });
    });
  }

  /** Only an empty department can go; one with people can be switched off. */
  @Delete('departments/:id')
  @RequirePermissions('employees.manage')
  removeDepartment(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const d = await tx.department.findFirst({ where: { id }, include: { _count: { select: { users: true } } } });
      if (!d) throw new NotFoundException('Department not found');
      if (d._count.users) throw new BadRequestException(`${d.name} still has ${d._count.users} ${d._count.users === 1 ? 'person' : 'people'}. Move them or switch it off.`);
      await tx.department.delete({ where: { id } });
      return { ok: true };
    });
  }
}
