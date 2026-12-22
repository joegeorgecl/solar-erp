import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { IsArray, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';
import { audit, ensureIds } from './helpers';

class TeamDto {
  @IsString() name: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() leaderId?: string | null;
  @IsArray() @IsUUID('4', { each: true }) memberIds: string[];
}

class RegionDto {
  @IsString() name: string;
  @IsOptional() @IsString() state?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
}

@Controller('teams')
export class TeamsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const teams = await tx.team.findMany({ orderBy: { name: 'asc' }, include: { members: { include: { user: { select: { id: true, name: true } } } } } });
      return teams.map((t) => ({ ...t, members: t.members.map((m) => m.user) }));
    });
  }

  @Post()
  @RequirePermissions('teams.manage')
  create(@Auth() auth: AuthContext, @Body() dto: TeamDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureIds(tx.user, [...dto.memberIds, ...(dto.leaderId ? [dto.leaderId] : [])], 'user');
      const cid = auth.companyId;
      const t = await tx.team.create({
        data: { companyId: cid, name: dto.name.trim(), leaderId: dto.leaderId ?? null, members: { create: [...new Set(dto.memberIds)].map((userId) => ({ companyId: cid, userId })) } },
      });
      await audit(tx, auth, 'team.create', 'team', t.id, { name: t.name });
      return t;
    });
  }

  @Patch(':id')
  @RequirePermissions('teams.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TeamDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureIds(tx.user, [...dto.memberIds, ...(dto.leaderId ? [dto.leaderId] : [])], 'user');
      const cid = auth.companyId;
      const t = await tx.team.update({
        where: { id },
        data: {
          name: dto.name.trim(),
          leaderId: dto.leaderId ?? null,
          members: { deleteMany: {}, create: [...new Set(dto.memberIds)].map((userId) => ({ companyId: cid, userId })) },
        },
      });
      await audit(tx, auth, 'team.update', 'team', id);
      return t;
    });
  }

  @Delete(':id')
  @RequirePermissions('teams.manage')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.team.delete({ where: { id } });
      await audit(tx, auth, 'team.delete', 'team', id, { name: t.name });
      return { ok: true };
    });
  }
}

@Controller('regions')
export class RegionsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) =>
      tx.region.findMany({ orderBy: { name: 'asc' }, include: { parent: { select: { id: true, name: true } }, _count: { select: { users: true } } } }),
    );
  }

  @Post()
  @RequirePermissions('regions.manage')
  create(@Auth() auth: AuthContext, @Body() dto: RegionDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureIds(tx.region, dto.parentId ? [dto.parentId] : [], 'parent region');
      const r = await tx.region.create({ data: { companyId: auth.companyId, name: dto.name.trim(), state: dto.state, parentId: dto.parentId ?? null } });
      await audit(tx, auth, 'region.create', 'region', r.id, { name: r.name });
      return r;
    });
  }

  @Patch(':id')
  @RequirePermissions('regions.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RegionDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (dto.parentId === id) throw new BadRequestException('A region cannot be inside itself');
      await ensureIds(tx.region, dto.parentId ? [dto.parentId] : [], 'parent region');
      const r = await tx.region.update({ where: { id }, data: { name: dto.name.trim(), state: dto.state, parentId: dto.parentId ?? null } });
      await audit(tx, auth, 'region.update', 'region', id);
      return r;
    });
  }

  @Delete(':id')
  @RequirePermissions('regions.manage')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.region.delete({ where: { id } });
      await audit(tx, auth, 'region.delete', 'region', id, { name: r.name });
      return { ok: true };
    });
  }
}
