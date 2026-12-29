import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { audit } from '../company/helpers';
import { PrismaService, Tx } from '../prisma/prisma.service';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class KitLine {
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(100000) qty: number;
  /** true: qty is per kW of the project, e.g. 2 panels per kW */
  @IsBoolean() perKw: boolean;
}

class KitDto {
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => KitLine) lines: KitLine[];
}

class KitEditDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => KitLine) lines?: KitLine[];
}

type StoredLine = { itemId: string; qty: number; perKw: boolean };

/**
 * Material kits, e.g. "3 kW on-grid": the usual items for a kind of job, fixed or per kW.
 * Loading a kit fills a project's material list; the list is then edited and saved as usual.
 */
@RequireModule('inventory')
@Controller('inv/kits')
export class KitsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('inventory.view', 'boq.manage')
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const kits = await tx.boqKit.findMany({ orderBy: { name: 'asc' } });
      const ids = [...new Set(kits.flatMap((k) => (k.lines as StoredLine[]).map((l) => l.itemId)))];
      const items = await tx.item.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, unit: true, status: true } });
      return kits.map((k) => ({
        ...k,
        lines: (k.lines as StoredLine[]).map((l) => ({ ...l, item: items.find((i) => i.id === l.itemId) ?? null })),
      }));
    });
  }

  @Post()
  @RequirePermissions('boq.manage')
  create(@Auth() auth: AuthContext, @Body() dto: KitDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lines = await this.cleanLines(tx, dto.lines);
      await this.uniqueName(tx, dto.name);
      const k = await tx.boqKit.create({ data: { companyId: auth.companyId, name: dto.name.trim(), notes: dto.notes?.trim() || null, active: dto.active ?? true, lines } });
      await audit(tx, auth, 'boq_kit.create', 'boq_kit', k.id, { name: k.name });
      return k;
    });
  }

  @Patch(':id')
  @RequirePermissions('boq.manage')
  edit(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: KitEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const k = await this.find(tx, id);
      if (dto.name && dto.name.trim() !== k.name) await this.uniqueName(tx, dto.name);
      const updated = await tx.boqKit.update({
        where: { id },
        data: {
          ...(dto.name && { name: dto.name.trim() }),
          ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
          ...(dto.active !== undefined && { active: dto.active }),
          ...(dto.lines && { lines: await this.cleanLines(tx, dto.lines) }),
        },
      });
      await audit(tx, auth, 'boq_kit.edit', 'boq_kit', id, { name: updated.name });
      return updated;
    });
  }

  @Delete(':id')
  @RequirePermissions('boq.manage')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const k = await this.find(tx, id);
      await tx.boqKit.delete({ where: { id } });
      await audit(tx, auth, 'boq_kit.delete', 'boq_kit', id, { name: k.name });
      return { ok: true };
    });
  }

  private async find(tx: Tx, id: string) {
    const k = await tx.boqKit.findUnique({ where: { id } });
    if (!k) throw new NotFoundException('Kit not found');
    return k;
  }

  private async uniqueName(tx: Tx, name: string) {
    if (await tx.boqKit.findFirst({ where: { name: { equals: name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A kit with this name already exists');
  }

  private async cleanLines(tx: Tx, lines: KitLine[]): Promise<StoredLine[]> {
    if (!lines.length) throw new BadRequestException('Add at least one item');
    if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new BadRequestException('An item appears twice; put it on one line');
    if ((await tx.item.count({ where: { id: { in: lines.map((l) => l.itemId) } } })) !== lines.length) throw new BadRequestException('Unknown item in the kit');
    return lines.map((l) => ({ itemId: l.itemId, qty: l.qty, perKw: l.perKw }));
  }
}
