import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Auth, AuthContext, RequirePermissions } from '../common/auth';
import { SERIES, formatCode } from '../common/numbering';
import { PrismaService } from '../prisma/prisma.service';
import { audit } from './helpers';

class SeriesDto {
  @IsOptional() @IsString() @MaxLength(30) prefix?: string;
  @IsOptional() @IsInt() @Min(1) @Max(10) padding?: number;
  /** The number the next document gets. Can only move forward, so numbers are never reused. */
  @IsOptional() @IsInt() @Min(1) next?: number;
}

/** Settings → Numbering: prefixes and running numbers for leads, quotes and later documents. */
@Controller('company/numbering')
export class NumberingController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('company.manage')
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.counter.findMany();
      return SERIES.map((s) => {
        const c = rows.find((r) => r.key === s.key);
        const prefix = c?.prefix ?? s.defaultPrefix;
        const padding = c?.padding ?? 4;
        const next = (c?.value ?? 0) + 1;
        return { key: s.key, label: s.label, prefix, padding, next, example: formatCode(prefix, padding, next, auth.timezone) };
      });
    });
  }

  @Patch(':key')
  @RequirePermissions('company.manage')
  update(@Auth() auth: AuthContext, @Param('key') key: string, @Body() dto: SeriesDto) {
    const s = SERIES.find((x) => x.key === key);
    if (!s) throw new NotFoundException('Unknown series');
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await tx.counter.findUnique({ where: { companyId_key: { companyId: auth.companyId, key } } });
      const current = c?.value ?? 0;
      if (dto.next !== undefined && dto.next <= current) {
        throw new BadRequestException(`The next number must be more than ${current}, the last one used`);
      }
      const data = {
        ...(dto.prefix !== undefined && { prefix: dto.prefix.trim() || null }),
        ...(dto.padding !== undefined && { padding: dto.padding }),
        ...(dto.next !== undefined && { value: dto.next - 1 }),
      };
      await tx.counter.upsert({
        where: { companyId_key: { companyId: auth.companyId, key } },
        create: { companyId: auth.companyId, key, value: 0, ...data },
        update: data,
      });
      await audit(tx, auth, 'numbering.update', 'counter', undefined, { key, ...dto });
      return { ok: true };
    });
  }
}
