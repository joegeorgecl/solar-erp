import * as bcrypt from 'bcryptjs';
import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Auth, AuthContext, PlatformOnly } from '../common/auth';
import { MODULES } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { provisionCompany } from './provision';
import { companyUsage } from '../company/usage';

const MODULE_KEYS = MODULES.map((m) => m.key);

class PlanDto {
  @IsString() @Matches(/^[a-z0-9_-]+$/, { message: 'code: lowercase letters, numbers, - and _ only' }) code: string;
  @IsString() name: string;
  @IsInt() @Min(0) priceMonthly: number;
  @IsInt() @Min(1) maxUsers: number;
  @IsInt() @Min(0) maxLeads: number;
  @IsInt() @Min(0) maxProjects: number;
  @IsInt() @Min(0) storageGb: number;
  @IsArray() @ArrayUnique() @IsIn(MODULE_KEYS, { each: true }) modules: string[];
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

class AdminDto {
  @IsString() name: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) password: string;
}

class CreateCompanyDto {
  @IsString() @Matches(/^[A-Za-z0-9]{2,10}$/, { message: 'code: 2–10 letters or numbers' }) code: string;
  @IsString() name: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() gstin?: string;
  @IsUUID() planId: string;
  @ValidateNested() @Type(() => AdminDto) admin: AdminDto;
}

class ResetPasswordDto {
  @IsString() @MinLength(8, { message: 'The password needs at least 8 characters' }) password: string;
}

class UpdateCompanyDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() gstin?: string;
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED']) status?: 'ACTIVE' | 'SUSPENDED';
}

@PlatformOnly()
@Controller('platform')
export class PlatformController {
  constructor(private prisma: PrismaService) {}

  private get db() {
    return this.prisma.admin;
  }

  @Get('modules')
  modules() {
    return MODULES;
  }

  // ── Plans ──
  @Get('plans')
  async plans() {
    const plans = await this.db.plan.findMany({ orderBy: [{ sortOrder: 'asc' }, { priceMonthly: 'asc' }], include: { _count: { select: { companies: true } } } });
    return plans.map(({ _count, ...p }) => ({ ...p, companyCount: _count.companies }));
  }

  @Post('plans')
  createPlan(@Body() dto: PlanDto) {
    return this.db.plan.create({ data: dto });
  }

  @Patch('plans/:id')
  updatePlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PlanDto) {
    return this.db.plan.update({ where: { id }, data: dto });
  }

  // ── Companies ──
  @Get('companies')
  async companies() {
    const rows = await this.db.company.findMany({
      orderBy: { createdAt: 'desc' },
      include: { plan: { select: { id: true, name: true, maxUsers: true, priceMonthly: true } }, _count: { select: { users: { where: { status: 'ACTIVE' } } } } },
    });
    return rows.map(({ _count, ...c }) => ({ ...c, activeUsers: _count.users }));
  }

  @Get('companies/:id')
  async company(@Param('id', ParseUUIDPipe) id: string) {
    const c = await this.db.company.findUnique({
      where: { id },
      include: {
        plan: true,
        users: {
          where: { roles: { some: { role: { isSystem: true } } } },
          select: { id: true, name: true, email: true, status: true, lastLoginAt: true },
        },
      },
    });
    if (!c) throw new NotFoundException('Company not found');
    const { users: admins, ...rest } = c;
    return { ...rest, admins, usage: await companyUsage(this.db, id) };
  }

  @Post('companies')
  async createCompany(@Body() dto: CreateCompanyDto) {
    const email = dto.admin.email.trim().toLowerCase();
    const taken =
      (await this.db.user.findUnique({ where: { email } })) || (await this.db.platformAdmin.findUnique({ where: { email } }));
    if (taken) throw new ConflictException('That admin email is already used by another account');
    return provisionCompany(this.db, dto);
  }

  /** Set a new password for one of a company's admins, e.g. when the only admin is locked out. Shown in the company's activity log. */
  @Post('companies/:id/admins/:userId/reset-password')
  async resetAdminPassword(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: ResetPasswordDto) {
    const u = await this.db.user.findFirst({ where: { id: userId, companyId: id, roles: { some: { role: { isSystem: true } } } }, select: { id: true } });
    if (!u) throw new NotFoundException('Admin not found in this company');
    if (!dto.password.trim()) throw new BadRequestException('Enter a password');
    await this.db.$transaction([
      this.db.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(dto.password, 10) } }),
      this.db.auditLog.create({ data: { companyId: id, userId: null, action: 'user.reset_password', entity: 'user', entityId: userId, data: { by: 'Software owner', platformAdminId: auth.id } } }),
    ]);
    return { ok: true };
  }

  @Patch('companies/:id')
  updateCompany(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCompanyDto) {
    return this.db.company.update({ where: { id }, data: dto, include: { plan: true } });
  }
}
