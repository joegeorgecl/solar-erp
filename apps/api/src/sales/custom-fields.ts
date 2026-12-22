import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { CustomField } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { audit } from '../company/helpers';
import { PrismaService, Tx } from '../prisma/prisma.service';

const TYPES = ['TEXT', 'NUMBER', 'DATE', 'SELECT', 'CHECKBOX'] as const;

/**
 * Checks and cleans custom-field values against the company's field definitions.
 * Returns the cleaned values, or a list of problems in plain words.
 * `requireAll` is for new records: required fields must then have a value.
 */
export function checkCustom(defs: CustomField[], input: Record<string, unknown> | undefined, requireAll: boolean) {
  const values: Record<string, string | number | boolean | null> = {};
  const errors: string[] = [];
  const given = input ?? {};
  for (const key of Object.keys(given)) {
    if (!defs.some((d) => d.key === key)) errors.push(`Unknown field "${key}"`);
  }
  for (const d of defs) {
    if (!d.active) continue;
    const has = Object.prototype.hasOwnProperty.call(given, d.key);
    const raw = given[d.key];
    const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
    if (empty) {
      if (d.required && d.type !== 'CHECKBOX' && (requireAll || has)) errors.push(`${d.label} is required`);
      if (has) values[d.key] = null;
      continue;
    }
    const text = typeof raw === 'string' ? raw.trim() : raw;
    switch (d.type) {
      case 'TEXT':
        if (String(text).length > 1000) errors.push(`${d.label} is too long`);
        else values[d.key] = String(text);
        break;
      case 'NUMBER': {
        const n = typeof text === 'number' ? text : Number(String(text).replace(/,/g, ''));
        if (!Number.isFinite(n)) errors.push(`${d.label} must be a number`);
        else values[d.key] = n;
        break;
      }
      case 'DATE': {
        const s = String(text);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(s).getTime())) errors.push(`${d.label} must be a date like 2026-12-31`);
        else values[d.key] = s;
        break;
      }
      case 'SELECT': {
        const match = d.options.find((o) => o.toLowerCase() === String(text).toLowerCase());
        if (!match) errors.push(`${d.label} must be one of: ${d.options.join(', ')}`);
        else values[d.key] = match;
        break;
      }
      case 'CHECKBOX': {
        if (typeof text === 'boolean') values[d.key] = text;
        else if (/^(yes|y|true|1)$/i.test(String(text))) values[d.key] = true;
        else if (/^(no|n|false|0)$/i.test(String(text))) values[d.key] = false;
        else errors.push(`${d.label} must be yes or no`);
        break;
      }
    }
  }
  return { values, errors };
}

/** Same as checkCustom, but throws a 400 with all problems. */
export function cleanCustom(defs: CustomField[], input: Record<string, unknown> | undefined, requireAll: boolean) {
  const { values, errors } = checkCustom(defs, input, requireAll);
  if (errors.length) throw new BadRequestException(errors);
  return values;
}

export const leadFields = (tx: Tx) => tx.customField.findMany({ where: { entity: 'lead' }, orderBy: { sortOrder: 'asc' } });

/** "Roof type" → "roof_type" */
const slug = (label: string) =>
  label.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'field';

class FieldDto {
  @IsString() @MinLength(1) @MaxLength(60) label: string;
  @IsIn(TYPES) type: (typeof TYPES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) options?: string[];
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

class ReorderDto {
  @IsArray() @IsUUID('4', { each: true }) ids: string[];
}

@RequireModule('sales')
@Controller('sales/fields')
export class CustomFieldsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) => leadFields(tx));
  }

  @Post()
  @RequirePermissions('sales.settings')
  create(@Auth() auth: AuthContext, @Body() dto: FieldDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const options = this.options(dto);
      const existing = await leadFields(tx);
      let key = slug(dto.label);
      for (let i = 2; existing.some((f) => f.key === key); i++) key = `${slug(dto.label)}_${i}`;
      const f = await tx.customField.create({
        data: {
          companyId: auth.companyId, entity: 'lead', key, label: dto.label.trim(), type: dto.type, options,
          required: !!dto.required, sortOrder: existing.length,
        },
      });
      await audit(tx, auth, 'field.create', 'custom_field', f.id, { label: f.label, type: f.type });
      return f;
    });
  }

  /** The type can't change once created: existing values would stop making sense. */
  @Patch(':id')
  @RequirePermissions('sales.settings')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FieldDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const f = await tx.customField.findUniqueOrThrow({ where: { id } });
      if (dto.type !== f.type) throw new BadRequestException("A field's type can't be changed. Add a new field instead.");
      return tx.customField.update({
        where: { id },
        data: { label: dto.label.trim(), options: this.options(dto), required: !!dto.required, active: dto.active ?? f.active },
      });
    });
  }

  @Post('reorder')
  @RequirePermissions('sales.settings')
  reorder(@Auth() auth: AuthContext, @Body() dto: ReorderDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await Promise.all(dto.ids.map((id, i) => tx.customField.update({ where: { id }, data: { sortOrder: i } })));
      return { ok: true };
    });
  }

  /** Deleting removes the field from forms; values already saved on leads are kept but hidden. */
  @Delete(':id')
  @RequirePermissions('sales.settings')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const f = await tx.customField.delete({ where: { id } });
      await audit(tx, auth, 'field.delete', 'custom_field', id, { label: f.label });
      return { ok: true };
    });
  }

  private options(dto: FieldDto) {
    if (dto.type !== 'SELECT') return [];
    const opts = [...new Set((dto.options ?? []).map((o) => o.trim()).filter(Boolean))];
    if (opts.length < 2) throw new BadRequestException('A dropdown needs at least two choices');
    return opts;
  }
}
