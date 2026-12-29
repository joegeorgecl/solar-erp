import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import { Auth, AuthContext } from '../common/auth';
import { audit } from '../company/helpers';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { cleanFields } from './forms';

const APPLIES = ['SURVEY', 'SERVICE', 'QC'] as const;
type Applies = (typeof APPLIES)[number];

class TemplateDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsIn(APPLIES) appliesTo: Applies;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) typeKeys?: string[];
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
  @IsArray() fields: unknown[];
}

class TemplateEditDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) typeKeys?: string[];
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
  @IsOptional() @IsArray() fields?: unknown[];
}

class ListQuery {
  @IsOptional() @IsIn(APPLIES) appliesTo?: Applies;
}

/**
 * Forms the company designs: site survey forms (Sales settings) and service forms (AMC settings).
 * Filling them happens on the visit and the ticket.
 */
@Controller('forms')
export class FormsController {
  constructor(private prisma: PrismaService) {}

  @Get('templates')
  list(@Auth() auth: AuthContext, @Query() q: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.formTemplate.findMany({
        where: q.appliesTo ? { appliesTo: q.appliesTo } : {},
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: { _count: { select: { responses: true } } },
      });
      return rows.map(({ _count, ...t }) => ({ ...t, used: _count.responses }));
    });
  }

  @Post('templates')
  create(@Auth() auth: AuthContext, @Body() dto: TemplateDto) {
    this.mayManage(auth, dto.appliesTo);
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const fields = cleanFields(dto.fields);
      const typeKeys = await this.typeKeys(tx, dto.appliesTo, dto.typeKeys);
      const last = await tx.formTemplate.aggregate({ where: { appliesTo: dto.appliesTo }, _max: { sortOrder: true } });
      const t = await tx.formTemplate.create({
        data: {
          companyId: auth.companyId, name: dto.name.trim(), appliesTo: dto.appliesTo, typeKeys, required: dto.required ?? false,
          active: dto.active ?? true, sortOrder: dto.sortOrder ?? (last._max.sortOrder ?? -1) + 1, fields: fields as object[],
        },
      });
      await audit(tx, auth, 'form_template.create', 'form_template', t.id, { name: t.name });
      return t;
    });
  }

  @Patch('templates/:id')
  edit(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.find(tx, id);
      this.mayManage(auth, t.appliesTo as Applies);
      const data: Record<string, unknown> = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.typeKeys !== undefined) data.typeKeys = await this.typeKeys(tx, t.appliesTo as Applies, dto.typeKeys);
      if (dto.required !== undefined) data.required = dto.required;
      if (dto.active !== undefined) data.active = dto.active;
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      if (dto.fields !== undefined) data.fields = cleanFields(dto.fields) as object[];
      const updated = await tx.formTemplate.update({ where: { id }, data });
      await audit(tx, auth, 'form_template.edit', 'form_template', id, { name: updated.name, changed: Object.keys(data) });
      return updated;
    });
  }

  @Delete('templates/:id')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await this.find(tx, id);
      this.mayManage(auth, t.appliesTo as Applies);
      if (await tx.formResponse.count({ where: { templateId: id } })) {
        throw new BadRequestException('This form has been filled in already. Turn it off instead, so the filled forms are kept.');
      }
      await tx.formTemplate.delete({ where: { id } });
      await audit(tx, auth, 'form_template.delete', 'form_template', id, { name: t.name });
      return { ok: true };
    });
  }

  private mayManage(auth: AuthContext, appliesTo: Applies) {
    const perm = appliesTo === 'SURVEY' ? 'sales.settings' : appliesTo === 'SERVICE' ? 'amc.manage' : 'ops.settings';
    if (!auth.permissions.has(perm)) throw new ForbiddenException('You cannot change these forms');
  }

  private async find(tx: Tx, id: string) {
    const t = await tx.formTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Form not found');
    return t;
  }

  /** Service forms can be limited to some ticket types; QC checklists name the workflow steps they belong to. */
  private async typeKeys(tx: Tx, appliesTo: Applies, keys?: string[]) {
    if (appliesTo === 'QC' && !keys?.length) throw new BadRequestException('Pick the project steps this checklist is for');
    if (appliesTo === 'SURVEY' || !keys?.length) return [];
    if (appliesTo === 'QC') {
      const known = new Set((await tx.workflowTemplate.findMany({ select: { steps: true } })).flatMap((w) => (w.steps as { key: string }[]).map((s) => s.key)));
      if (keys.some((k) => !known.has(k))) throw new BadRequestException('Unknown project step');
      return [...new Set(keys)];
    }
    const known = await tx.serviceType.findMany({ where: { kind: 'type', key: { in: keys } }, select: { key: true } });
    if (known.length !== new Set(keys).size) throw new BadRequestException('Unknown ticket type');
    return [...new Set(keys)];
  }
}
