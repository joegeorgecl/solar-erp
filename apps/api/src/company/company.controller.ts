import { Body, Controller, Get, Patch } from '@nestjs/common';
import { IsEmail, IsOptional, IsString, IsTimeZone } from 'class-validator';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { MODULES } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';
import { companyUsage } from './usage';

class UpdateCompanyDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() gstin?: string;
  @IsOptional() @IsTimeZone() timezone?: string;
}

@Controller('company')
export class CompanyController {
  constructor(private prisma: PrismaService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) =>
      tx.company.findUniqueOrThrow({
        where: { id: auth.companyId },
        select: { id: true, code: true, name: true, email: true, phone: true, address: true, gstin: true, timezone: true, createdAt: true },
      }),
    );
  }

  @Patch()
  @RequirePermissions('company.manage')
  update(@Auth() auth: AuthContext, @Body() dto: UpdateCompanyDto) {
    // companies is read-only for the app role, so this one write goes through the owner connection, scoped to the caller's company.
    return this.prisma.admin.$transaction(async (db) => {
      const c = await db.company.update({ where: { id: auth.companyId }, data: dto });
      await db.auditLog.create({ data: { companyId: auth.companyId, userId: auth.id, action: 'company.update', entity: 'company', entityId: c.id, data: dto as object } });
      return c;
    });
  }

  /** Plan, limits and what's been used. Drives the "plan nearly used up" banner. */
  @Get('usage')
  async usage(@Auth() auth: AuthContext) {
    const u = await this.prisma.tenant(auth.companyId, (tx) => companyUsage(tx, auth.companyId));
    return { ...u, modules: MODULES.map((m) => ({ ...m, enabled: u.plan.modules.includes(m.key) })) };
  }

  @Get('audit')
  @RequirePermissions('audit.view')
  async auditLog(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const logs = await tx.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
      const ids = [...new Set(logs.map((l) => l.userId).filter(Boolean))] as string[];
      const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
      const names = new Map(users.map((u) => [u.id, u.name]));
      return logs.map((l) => ({ ...l, userName: l.userId ? names.get(l.userId) ?? 'Unknown' : ((l.data as { by?: string } | null)?.by ?? 'System') }));
    });
  }
}

