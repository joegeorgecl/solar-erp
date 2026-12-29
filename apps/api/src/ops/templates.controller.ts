import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';
import { ensureDocsDefaults } from '../docs/subsidy';
import { checkTemplate, ensureOpsDefaults, TRACKS, TRIGGERS, type Trigger } from './workflow';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class StepDto {
  @IsString() @MinLength(1) @MaxLength(40) key: string;
  @IsIn(TRACKS) track: 'work' | 'docs';
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsInt() @Min(0) @Max(730) days: number;
  @IsOptional() @nullable() @IsUUID() roleId?: string | null;
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) dependsOn: string[];
  @IsOptional() @nullable() @IsString() @MaxLength(40) paymentKey?: string | null;
  @IsOptional() @nullable() @IsIn(Object.keys(TRIGGERS)) trigger?: Trigger | null;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID('4', { each: true }) docTypeIds?: string[];
}

class StageDto {
  @IsString() @MinLength(1) @MaxLength(40) key: string;
  @IsString() @MinLength(1) @MaxLength(80) label: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100) pct: number;
}

class TemplateDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => StepDto) steps: StepDto[];
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => StageDto) paymentPlan: StageDto[];
  @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(120, { each: true }) documents: string[];
}

/** Workflow templates: how a project runs. Editing one changes future projects only; running ones keep their copy. */
@RequireModule('operations')
@Controller('ops/templates')
export class TemplatesController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('ops.settings', 'projects.manage')
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureOpsDefaults(tx, auth.companyId);
      await ensureDocsDefaults(tx, auth.companyId);
      const [items, roles, docTypes] = await Promise.all([
        tx.workflowTemplate.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], include: { _count: { select: { projects: true } } } }),
        tx.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        tx.docType.findMany({ where: { retired: false }, select: { id: true, name: true, authority: true }, orderBy: [{ authority: 'asc' }, { name: 'asc' }] }),
      ]);
      return { items, roles, docTypes };
    });
  }

  @Post()
  @RequirePermissions('ops.settings')
  create(@Auth() auth: AuthContext, @Body() dto: TemplateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const { steps, plan } = checkTemplate(dto.steps, dto.paymentPlan);
      await this.checkRoles(tx, steps.map((s) => s.roleId));
      await this.checkDocTypes(tx, steps.flatMap((s) => s.docTypeIds ?? []));
      if (await tx.workflowTemplate.findFirst({ where: { name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A template with this name exists');
      if (dto.isDefault) await tx.workflowTemplate.updateMany({ data: { isDefault: false } });
      return tx.workflowTemplate.create({
        data: {
          companyId: auth.companyId, name: dto.name.trim(), isDefault: !!dto.isDefault, active: dto.active ?? true,
          steps: steps as unknown as Prisma.InputJsonValue, paymentPlan: plan as unknown as Prisma.InputJsonValue, documents: clean(dto.documents),
        },
      });
    });
  }

  @Patch(':id')
  @RequirePermissions('ops.settings')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.workflowTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Template not found');
      const { steps, plan } = checkTemplate(dto.steps, dto.paymentPlan);
      await this.checkRoles(tx, steps.map((s) => s.roleId));
      await this.checkDocTypes(tx, steps.flatMap((s) => s.docTypeIds ?? []));
      if (await tx.workflowTemplate.findFirst({ where: { id: { not: id }, name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A template with this name exists');
      if (t.isDefault && dto.isDefault === false) throw new BadRequestException('Make another template the default instead');
      if (t.isDefault && dto.active === false) throw new BadRequestException('The default template cannot be switched off');
      if (dto.isDefault) await tx.workflowTemplate.updateMany({ where: { id: { not: id } }, data: { isDefault: false } });
      return tx.workflowTemplate.update({
        where: { id },
        data: {
          name: dto.name.trim(), isDefault: dto.isDefault ?? t.isDefault, active: dto.isDefault ? true : dto.active ?? t.active,
          steps: steps as unknown as Prisma.InputJsonValue, paymentPlan: plan as unknown as Prisma.InputJsonValue, documents: clean(dto.documents),
        },
      });
    });
  }

  @Delete(':id')
  @RequirePermissions('ops.settings')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.workflowTemplate.findUnique({ where: { id }, include: { _count: { select: { projects: true } } } });
      if (!t) throw new NotFoundException('Template not found');
      if (t.isDefault) throw new BadRequestException('Make another template the default before deleting this one');
      if (t._count.projects) throw new BadRequestException(`${t._count.projects} project(s) were made from it. Switch it off instead.`);
      await tx.workflowTemplate.delete({ where: { id } });
      return { ok: true };
    });
  }

  private async checkDocTypes(tx: Prisma.TransactionClient, ids: string[]) {
    const want = [...new Set(ids)];
    if (want.length && (await tx.docType.count({ where: { id: { in: want } } })) !== want.length) throw new BadRequestException('A step asks for a document that is not in the document catalog');
  }

  private async checkRoles(tx: Prisma.TransactionClient, ids: (string | null | undefined)[]) {
    const want = [...new Set(ids.filter((x): x is string => !!x))];
    if (want.length && (await tx.role.count({ where: { id: { in: want } } })) !== want.length) throw new BadRequestException('A step names a role that does not exist');
  }
}

const clean = (list: string[]) => [...new Set(list.map((d) => d.trim()).filter(Boolean))];
