import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { IsArray, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { ALL_PERMISSION_KEYS, PERMISSIONS } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { audit } from './helpers';

class RoleDto {
  @IsString() name: string;
  @IsOptional() @IsString() description?: string;
  @IsArray() @IsIn(ALL_PERMISSION_KEYS, { each: true }) permissions: string[];
  @IsOptional() @IsInt() @Min(0) @Max(100) maxDiscount?: number;
}

@Controller('roles')
export class RolesController {
  constructor(private prisma: PrismaService) {}

  /** Permissions this company can grant: organisation ones plus those of modules on its plan. */
  @Get('permissions')
  catalog(@Auth() auth: AuthContext) {
    return PERMISSIONS.filter((p) => !p.module || auth.modules.includes(p.module));
  }

  @Get()
  @RequirePermissions('roles.manage', 'users.manage', 'users.view')
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const roles = await tx.role.findMany({ orderBy: [{ isSystem: 'desc' }, { name: 'asc' }], include: { _count: { select: { users: true } } } });
      return roles.map(({ _count, ...r }) => ({ ...r, userCount: _count.users }));
    });
  }

  @Post()
  @RequirePermissions('roles.manage')
  create(@Auth() auth: AuthContext, @Body() dto: RoleDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.role.create({ data: { companyId: auth.companyId, name: dto.name.trim(), description: dto.description, permissions: dto.permissions, maxDiscount: dto.maxDiscount ?? 0 } });
      await audit(tx, auth, 'role.create', 'role', r.id, { name: r.name });
      return r;
    });
  }

  @Patch(':id')
  @RequirePermissions('roles.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { id } });
      // The Admin role always keeps every permission, so nobody can lock the company out.
      const permissions = role.isSystem ? ALL_PERMISSION_KEYS : dto.permissions;
      const r = await tx.role.update({ where: { id }, data: { name: role.isSystem ? role.name : dto.name.trim(), description: dto.description, permissions, maxDiscount: dto.maxDiscount } });
      await audit(tx, auth, 'role.update', 'role', id, { permissions });
      return r;
    });
  }

  @Delete(':id')
  @RequirePermissions('roles.manage')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { id }, include: { _count: { select: { users: true } } } });
      if (role.isSystem) throw new BadRequestException('The Admin role cannot be deleted');
      if (role._count.users) throw new BadRequestException(`${role._count.users} user(s) still have this role. Change their role first.`);
      await tx.role.delete({ where: { id } });
      await audit(tx, auth, 'role.delete', 'role', id, { name: role.name });
      return { ok: true };
    });
  }
}
