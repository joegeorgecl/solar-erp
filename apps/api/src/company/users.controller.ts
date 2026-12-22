import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ArrayNotEmpty, IsArray, IsEmail, IsIn, IsOptional, IsString, IsUUID, MinLength, ValidateIf } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { handOverWork, openWork } from '../ops/workflow';
import { audit, ensureIds } from './helpers';

class CreateUserDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsOptional() @IsString() phone?: string;
  @IsString() @MinLength(8) password: string;
  @IsArray() @ArrayNotEmpty({ message: 'Pick at least one role' }) @IsUUID('4', { each: true }) roleIds: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) teamIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) regionIds?: string[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() managerId?: string | null;
}

class UpdateUserDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsArray() @ArrayNotEmpty({ message: 'Pick at least one role' }) @IsUUID('4', { each: true }) roleIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) teamIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) regionIds?: string[];
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() managerId?: string | null;
  @IsOptional() @IsIn(['ACTIVE', 'DEACTIVATED']) status?: 'ACTIVE' | 'DEACTIVATED';
  /** With status DEACTIVATED: who takes over their open project work (null leaves it unassigned). Left out, the work stays with them. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() handOverTo?: string | null;
}

class ResetPasswordDto {
  @IsString() @MinLength(8) password: string;
}

const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
  manager: { select: { id: true, name: true } },
  roles: { select: { role: { select: { id: true, name: true, isSystem: true } } } },
  teams: { select: { team: { select: { id: true, name: true } } } },
  regions: { select: { region: { select: { id: true, name: true } } } },
} as const;

type Row = { roles: { role: any }[]; teams: { team: any }[]; regions: { region: any }[] } & Record<string, any>;
const flat = (u: Row) => ({ ...u, roles: u.roles.map((r) => r.role), teams: u.teams.map((t) => t.team), regions: u.regions.map((r) => r.region) });

@Controller('users')
export class UsersController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('users.view', 'users.manage')
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) =>
      (await tx.user.findMany({ select: userSelect, orderBy: { name: 'asc' } })).map(flat),
    );
  }

  @Post()
  @RequirePermissions('users.manage')
  async create(@Auth() auth: AuthContext, @Body() dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase();
    // Emails are unique across every company, so check with the owner connection (row-level security would hide other companies).
    if ((await this.prisma.admin.user.findUnique({ where: { email } })) || (await this.prisma.admin.platformAdmin.findUnique({ where: { email } }))) {
      throw new ConflictException('This email is already used by another account');
    }
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkSeat(tx, auth.companyId);
      await this.checkRefs(tx, dto);
      const cid = auth.companyId;
      const u = await tx.user.create({
        data: {
          companyId: cid,
          email,
          name: dto.name,
          phone: dto.phone,
          managerId: dto.managerId ?? null,
          passwordHash: await bcrypt.hash(dto.password, 10),
          roles: { create: dto.roleIds.map((roleId) => ({ companyId: cid, roleId })) },
          teams: { create: (dto.teamIds ?? []).map((teamId) => ({ companyId: cid, teamId })) },
          regions: { create: (dto.regionIds ?? []).map((regionId) => ({ companyId: cid, regionId })) },
        },
        select: userSelect,
      });
      await audit(tx, auth, 'user.create', 'user', u.id, { email });
      return flat(u);
    });
  }

  /** Open project work, so the admin can hand it over before deactivating someone. */
  @Get(':id/open-work')
  @RequirePermissions('users.manage')
  openWork(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, (tx) => openWork(tx, id));
  }

  @Patch(':id')
  @RequirePermissions('users.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const current = await tx.user.findUniqueOrThrow({ where: { id }, include: { roles: { include: { role: true } } } });
      await this.checkRefs(tx, dto);
      if (dto.managerId === id) throw new BadRequestException('A user cannot be their own manager');

      if (dto.status === 'DEACTIVATED' && id === auth.id) throw new ForbiddenException('You cannot deactivate yourself');
      if (dto.status === 'ACTIVE' && current.status !== 'ACTIVE') await this.checkSeat(tx, auth.companyId);
      if (dto.handOverTo !== undefined && dto.status !== 'DEACTIVATED') throw new BadRequestException('Work is handed over only when deactivating someone');
      if (dto.handOverTo === id) throw new BadRequestException('Pick someone else to take over');
      if (dto.handOverTo && !(await tx.user.count({ where: { id: dto.handOverTo, status: 'ACTIVE' } }))) throw new BadRequestException('The person taking over must be an active user');

      // Never leave the company without an active Admin.
      const wasAdmin = current.roles.some((r) => r.role.isSystem);
      const losesAdmin =
        wasAdmin &&
        (dto.status === 'DEACTIVATED' ||
          (dto.roleIds && !(await tx.role.count({ where: { id: { in: dto.roleIds }, isSystem: true } }))));
      if (losesAdmin) {
        const admins = await tx.user.count({ where: { status: 'ACTIVE', roles: { some: { role: { isSystem: true } } } } });
        if (admins <= 1) throw new BadRequestException('The company needs at least one active Admin');
      }

      const cid = auth.companyId;
      const u = await tx.user.update({
        where: { id },
        data: {
          name: dto.name,
          phone: dto.phone,
          status: dto.status,
          managerId: dto.managerId === undefined ? undefined : dto.managerId,
          roles: dto.roleIds && { deleteMany: {}, create: dto.roleIds.map((roleId) => ({ companyId: cid, roleId })) },
          teams: dto.teamIds && { deleteMany: {}, create: dto.teamIds.map((teamId) => ({ companyId: cid, teamId })) },
          regions: dto.regionIds && { deleteMany: {}, create: dto.regionIds.map((regionId) => ({ companyId: cid, regionId })) },
        },
        select: userSelect,
      });
      const moved = dto.handOverTo !== undefined ? await handOverWork(tx, cid, auth.id, id, dto.handOverTo) : undefined;
      await audit(tx, auth, dto.status && dto.status !== current.status ? `user.${dto.status.toLowerCase()}` : 'user.update', 'user', id, moved && { handOverTo: dto.handOverTo, ...moved });
      return flat(u);
    });
  }

  @Post(':id/reset-password')
  @RequirePermissions('users.manage')
  resetPassword(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResetPasswordDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(dto.password, 10) } });
      await audit(tx, auth, 'user.reset_password', 'user', id);
      return { ok: true };
    });
  }

  private async checkSeat(tx: Tx, companyId: string) {
    const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, include: { plan: true } });
    const used = await tx.user.count({ where: { status: 'ACTIVE' } });
    if (used >= company.plan.maxUsers) {
      throw new ForbiddenException(
        `All ${company.plan.maxUsers} user seats on your ${company.plan.name} plan are in use. Deactivate a user or upgrade your plan.`,
      );
    }
  }

  private async checkRefs(tx: Tx, dto: { roleIds?: string[]; teamIds?: string[]; regionIds?: string[]; managerId?: string | null }) {
    await ensureIds(tx.role, dto.roleIds, 'role');
    await ensureIds(tx.team, dto.teamIds, 'team');
    await ensureIds(tx.region, dto.regionIds, 'region');
    await ensureIds(tx.user, dto.managerId ? [dto.managerId] : [], 'manager');
  }
}
