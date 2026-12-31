import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { nextCode } from '../common/numbering';
import { PrismaService } from '../prisma/prisma.service';
import { today } from '../ops/workflow';
import { serialsIn } from './serials';
import { allocateArrivals, applyMove, averageIn, q3 } from './stock';

/** Why goods came in without a purchase order. */
export const RECEIPT_SOURCES = ['Vendor replacement', 'Free sample', 'Customer supplied', 'From another branch', 'Bought without a PO', 'Other'];

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class LineDto {
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  /** Rupees a unit, before tax. Left out (a free replacement, the customer's own goods): the average cost stays as it is. */
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[];
}

class ReceiptDto {
  @IsUUID() warehouseId: string;
  @IsOptional() @nullable() @IsUUID() vendorId?: string | null;
  @IsIn(RECEIPT_SOURCES) source: string;
  @IsOptional() @nullable() @IsString() @MaxLength(80) reference?: string | null;
  @IsOptional() @nullable() @IsDateString() receivedOn?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'Add what arrived' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[];
}

const num = (d: { toNumber(): number } | null | undefined) => (d ? d.toNumber() : 0);

/** Goods received without a purchase order: they enter stock like a PO receipt, with a record of where they came from. */
@RequireModule('inventory')
@Controller('inv/receipts')
export class ReceiptsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('inventory.view', 'po.receive')
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.stockReceipt.findMany({
        orderBy: [{ receivedOn: 'desc' }, { createdAt: 'desc' }], take: 300,
        include: { warehouse: { select: { name: true } }, vendor: { select: { id: true, name: true } }, user: { select: { name: true } }, moves: { select: { qty: true, unitCost: true, item: { select: { name: true, unit: true } } } } },
      });
      return plain({
        sources: RECEIPT_SOURCES,
        receipts: rows.map(({ moves, ...r }) => ({
          ...r,
          lines: moves.map((m) => ({ item: m.item.name, unit: m.item.unit, qty: num(m.qty), unitCost: m.unitCost == null ? null : num(m.unitCost) })),
          value: Math.round(moves.reduce((a, m) => a + num(m.qty) * num(m.unitCost), 0)),
        })),
      });
    });
  }

  @Post()
  @RequirePermissions('po.receive')
  create(@Auth() auth: AuthContext, @Body() dto: ReceiptDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const wh = await tx.warehouse.findUnique({ where: { id: dto.warehouseId } });
      if (!wh || !wh.active) throw new BadRequestException('Pick an open warehouse');
      if (dto.vendorId && !(await tx.vendor.findUnique({ where: { id: dto.vendorId } }))) throw new BadRequestException('Unknown vendor');
      const items = await tx.item.findMany({ where: { id: { in: dto.lines.map((l) => l.itemId) } } });
      if (new Set(dto.lines.map((l) => l.itemId)).size !== dto.lines.length) throw new BadRequestException('An item is listed twice. Put it on one line.');
      const day = dto.receivedOn ? new Date(dto.receivedOn.slice(0, 10)) : today(auth.timezone);
      if (day > today(auth.timezone)) throw new BadRequestException('The date received cannot be in the future');
      const code = await nextCode(tx, auth.companyId, 'receipt', auth.timezone);
      const r = await tx.stockReceipt.create({
        data: {
          companyId: auth.companyId, code, warehouseId: wh.id, vendorId: dto.vendorId ?? null, source: dto.source,
          reference: dto.reference?.trim() || null, receivedOn: day, note: dto.note?.trim() || null, userId: auth.id,
        },
      });
      for (const l of dto.lines) {
        const item = items.find((i) => i.id === l.itemId);
        if (!item) throw new BadRequestException('Unknown item');
        if (item.status === 'DISCONTINUED') throw new BadRequestException(`${item.name} is discontinued`);
        const qty = q3(l.qty);
        if (item.serialTracked && !Number.isInteger(qty)) throw new BadRequestException(`${item.name} is counted in whole units`);
        await serialsIn(tx, auth.companyId, item, qty, l.serials, { warehouseId: wh.id, required: true, note: `${code} · ${dto.source}` });
        if (l.unitCost != null) await averageIn(tx, item.id, qty, l.unitCost);
        await applyMove(tx, {
          companyId: auth.companyId, warehouseId: wh.id, itemId: item.id, type: 'RECEIPT', qty, unitCost: l.unitCost ?? null, receiptId: r.id,
          reference: [code, dto.reference?.trim()].filter(Boolean).join(' · '), note: [dto.source, dto.note?.trim()].filter(Boolean).join(': '), userId: auth.id,
        });
      }
      await allocateArrivals(tx, auth.companyId, wh.id, dto.lines.map((l) => l.itemId), auth.id);
      return { id: r.id, code };
    });
  }

  @Get(':id')
  @RequirePermissions('inventory.view', 'po.receive')
  one(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.stockReceipt.findUnique({
        where: { id },
        include: { warehouse: { select: { name: true } }, vendor: { select: { id: true, name: true } }, user: { select: { name: true } }, moves: { include: { item: { select: { id: true, sku: true, name: true, unit: true } } } } },
      });
      if (!r) throw new NotFoundException('Receipt not found');
      const serials = await tx.itemSerial.findMany({ where: { note: { startsWith: `${r.code} · ` } }, select: { itemId: true, serial: true } });
      return plain({ ...r, serials });
    });
  }
}
