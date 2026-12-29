import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { MoveType, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, NotEquals, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { dayStart } from '../common/dates';
import { plain } from '../common/decimal';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { today } from '../ops/workflow';
import { moveSerials, serialsIn } from './serials';
import { allocateArrivals, applyMove, averageIn, ensureInventoryDefaults, freeQty, q3 } from './stock';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (d: Prisma.Decimal | null | undefined) => (d ? d.toNumber() : 0);

class AdjustDto {
  @IsUUID() warehouseId: string;
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @NotEquals(0) qty: number; // + found / opening stock, − lost / counted short
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost?: number | null; // for stock coming in: moves the average cost
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[];
}

class TransferDto {
  @IsUUID() fromId: string;
  @IsUUID() toId: string;
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[];
}

class ReturnDto {
  @IsUUID() warehouseId: string;
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  @IsIn(['staff', 'other']) source: string; // returns from a project site are logged on the project
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

class CheckDto {
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) usable: number;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) damaged: number;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) damagedSerials?: string[];
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

class ScrapDto {
  @IsUUID() warehouseId: string;
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[];
}

class LedgerQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2000) size?: number;
}

class WhQuery {
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsString() category?: string;
}

class ReportQuery {
  @IsIn(['stock', 'movement', 'purchase', 'consumption']) kind: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
}

/** The ledger and everything that moves stock outside purchase orders and dispatches. */
@RequireModule('inventory')
@Controller('inv')
export class StockController {
  constructor(private prisma: PrismaService) {}

  @Get('ledger')
  @RequirePermissions('inventory.view')
  ledger(@Auth() auth: AuthContext, @Query() f: LedgerQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const size = f.size ?? 50, page = f.page ?? 1;
      const where: Prisma.StockMoveWhereInput = {
        ...(f.warehouseId && { warehouseId: f.warehouseId }),
        ...(f.itemId && { itemId: f.itemId }),
        ...(f.projectId && { projectId: f.projectId }),
        ...(f.type && { type: f.type as MoveType }),
        ...((f.from || f.to) && { createdAt: { ...(f.from && { gte: dayStart(auth.timezone, f.from) }), ...(f.to && { lt: dayStart(auth.timezone, addDay(f.to)) }) } }),
        ...(f.q?.trim() && { OR: [{ item: { name: { contains: f.q.trim(), mode: 'insensitive' } } }, { item: { sku: { contains: f.q.trim(), mode: 'insensitive' } } }, { reference: { contains: f.q.trim(), mode: 'insensitive' } }] }),
      };
      const since = new Date(Date.now() - 30 * 86_400_000);
      const physical: MoveType[] = ['RECEIPT', 'ADJUSTMENT', 'RETURN', 'TRANSFER_IN', 'TRANSFER_OUT', 'DISPATCH'];
      const [items, total, last30] = await Promise.all([
        tx.stockMove.findMany({
          where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * size, take: size,
          include: { item: { select: { id: true, sku: true, name: true, unit: true } }, warehouse: { select: { name: true } }, user: { select: { name: true } }, project: { select: { id: true, code: true, name: true } } },
        }),
        tx.stockMove.count({ where }),
        tx.stockMove.findMany({ where: { createdAt: { gte: since }, type: { in: physical }, ...(f.warehouseId && { warehouseId: f.warehouseId }) }, select: { qty: true } }),
      ]);
      const unitsIn = last30.filter((m) => num(m.qty) > 0).reduce((a, m) => a + num(m.qty), 0);
      const unitsOut = last30.filter((m) => num(m.qty) < 0).reduce((a, m) => a + num(m.qty), 0);
      return plain({ items, total, page, pageSize: size, summary: { unitsIn: q3(unitsIn), unitsOut: q3(unitsOut), net: q3(unitsIn + unitsOut), count: last30.length } });
    });
  }

  @Post('adjust')
  @RequirePermissions('stock.adjust')
  adjust(@Auth() auth: AuthContext, @Body() dto: AdjustDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRefs(tx, dto.warehouseId, dto.itemId);
      const item = await tx.item.findUniqueOrThrow({ where: { id: dto.itemId } });
      if (dto.qty > 0) await serialsIn(tx, auth.companyId, item, dto.qty, dto.serials, { warehouseId: dto.warehouseId, required: false, note: dto.reason.trim() });
      else await moveSerials(tx, auth.companyId, item, -dto.qty, dto.serials, { exact: false, from: ['IN_STOCK'], where: { warehouseId: dto.warehouseId }, to: { status: 'WRITTEN_OFF', warehouseId: null, note: dto.reason.trim() }, place: 'at this warehouse' });
      if (dto.qty > 0 && dto.unitCost != null) await averageIn(tx, dto.itemId, dto.qty, dto.unitCost);
      await applyMove(tx, {
        companyId: auth.companyId, warehouseId: dto.warehouseId, itemId: dto.itemId, type: 'ADJUSTMENT', qty: dto.qty,
        unitCost: dto.qty > 0 && dto.unitCost != null ? dto.unitCost : num(item.avgCost), note: dto.reason.trim(), userId: auth.id,
      });
      if (dto.qty > 0) await allocateArrivals(tx, auth.companyId, dto.warehouseId, [dto.itemId], auth.id);
      return { ok: true };
    });
  }

  @Post('transfer')
  @RequirePermissions('stock.adjust')
  transfer(@Auth() auth: AuthContext, @Body() dto: TransferDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (dto.fromId === dto.toId) throw new BadRequestException('Pick two different warehouses');
      await this.checkRefs(tx, dto.fromId, dto.itemId);
      await this.checkRefs(tx, dto.toId, dto.itemId);
      const [from, to, item] = await Promise.all([tx.warehouse.findUniqueOrThrow({ where: { id: dto.fromId } }), tx.warehouse.findUniqueOrThrow({ where: { id: dto.toId } }), tx.item.findUniqueOrThrow({ where: { id: dto.itemId } })]);
      if (dto.qty > (await freeQty(tx, dto.fromId, dto.itemId))) throw new BadRequestException(`Only ${await freeQty(tx, dto.fromId, dto.itemId)} ${item.unit} of ${item.name} is free at ${from.name}`);
      await moveSerials(tx, auth.companyId, item, dto.qty, dto.serials, { exact: false, from: ['IN_STOCK'], where: { warehouseId: dto.fromId }, to: { status: 'IN_STOCK', warehouseId: dto.toId }, place: `at ${from.name}` });
      const base = { companyId: auth.companyId, itemId: dto.itemId, unitCost: num(item.avgCost), note: dto.note?.trim() || null, userId: auth.id };
      await applyMove(tx, { ...base, warehouseId: dto.fromId, type: 'TRANSFER_OUT', qty: -dto.qty, reference: `To ${to.name}` });
      await applyMove(tx, { ...base, warehouseId: dto.toId, type: 'TRANSFER_IN', qty: dto.qty, reference: `From ${from.name}` });
      await allocateArrivals(tx, auth.companyId, dto.toId, [dto.itemId], auth.id);
      return { ok: true };
    });
  }

  // ── Returns: nothing comes back into stock until someone checks it ──

  @Get('returns')
  @RequirePermissions('inventory.view')
  returns(@Auth() auth: AuthContext, @Query('status') status?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) =>
      plain(await tx.stockReturn.findMany({
        where: status === 'checked' ? { status: 'CHECKED' } : { status: 'PENDING' },
        orderBy: { createdAt: status === 'checked' ? 'desc' : 'asc' }, take: 200,
        include: { item: { select: { id: true, sku: true, name: true, unit: true, serialTracked: true } }, warehouse: { select: { name: true } }, project: { select: { id: true, code: true, name: true } }, createdBy: { select: { name: true } }, checkedBy: { select: { name: true } } },
      })),
    );
  }

  @Post('returns')
  @RequirePermissions('stock.adjust', 'dispatch.manage')
  logReturn(@Auth() auth: AuthContext, @Body() dto: ReturnDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRefs(tx, dto.warehouseId, dto.itemId);
      return plain(await tx.stockReturn.create({ data: { companyId: auth.companyId, warehouseId: dto.warehouseId, itemId: dto.itemId, qty: dto.qty, source: dto.source, reason: dto.reason?.trim() || null, createdById: auth.id } }));
    });
  }

  @Post('returns/:id/check')
  @RequirePermissions('stock.adjust')
  check(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CheckDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.stockReturn.findUnique({ where: { id }, include: { item: true, project: { select: { code: true } } } });
      if (!r) throw new NotFoundException('Return not found');
      if (r.status !== 'PENDING') throw new BadRequestException('This return is already checked');
      if (Math.abs(q3(dto.usable + dto.damaged) - num(r.qty)) > 0.0005) throw new BadRequestException(`Usable and damaged must add up to the ${num(r.qty)} ${r.item.unit} that came back`);
      const base = { companyId: auth.companyId, warehouseId: r.warehouseId, itemId: r.itemId, projectId: r.projectId, unitCost: num(r.item.avgCost), reference: r.project?.code ?? 'Return', note: dto.note?.trim() || r.reason, userId: auth.id };
      if (r.item.serialTracked) {
        // Units that came back from a site wait as RETURNED: the damaged ones are named, the rest go back on the shelf.
        await moveSerials(tx, auth.companyId, r.item, dto.damaged, dto.damagedSerials, { exact: false, from: ['RETURNED'], where: { warehouseId: r.warehouseId }, to: { status: 'DAMAGED' }, place: 'waiting at this warehouse' });
        const back = await tx.itemSerial.findMany({ where: { itemId: r.itemId, status: 'RETURNED', warehouseId: r.warehouseId, ...(r.projectId && { projectId: r.projectId }) }, take: Math.floor(dto.usable), orderBy: { updatedAt: 'asc' }, select: { id: true } });
        if (back.length) await tx.itemSerial.updateMany({ where: { id: { in: back.map((x) => x.id) } }, data: { status: 'IN_STOCK', projectId: null, dispatchId: null } });
      }
      if (dto.usable > 0) await applyMove(tx, { ...base, type: 'RETURN', qty: dto.usable });
      if (dto.damaged > 0) await applyMove(tx, { ...base, type: 'DAMAGED', qty: dto.damaged });
      await tx.stockReturn.update({ where: { id }, data: { status: 'CHECKED', usable: dto.usable, damaged: dto.damaged, checkNote: dto.note?.trim() || null, checkedById: auth.id, checkedAt: new Date() } });
      if (dto.usable > 0) await allocateArrivals(tx, auth.companyId, r.warehouseId, [r.itemId], auth.id);
      return { ok: true };
    });
  }

  /** Damaged stock that is beyond use leaves the books. */
  @Post('scrap')
  @RequirePermissions('stock.adjust')
  scrap(@Auth() auth: AuthContext, @Body() dto: ScrapDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRefs(tx, dto.warehouseId, dto.itemId);
      const item = await tx.item.findUniqueOrThrow({ where: { id: dto.itemId } });
      await moveSerials(tx, auth.companyId, item, dto.qty, dto.serials, { exact: false, from: ['DAMAGED'], where: { warehouseId: dto.warehouseId }, to: { status: 'WRITTEN_OFF', warehouseId: null, note: dto.reason.trim() }, place: 'at this warehouse' });
      await applyMove(tx, { companyId: auth.companyId, warehouseId: dto.warehouseId, itemId: dto.itemId, type: 'SCRAP', qty: -dto.qty, unitCost: num(item.avgCost), note: dto.reason.trim(), userId: auth.id });
      return { ok: true };
    });
  }

  /** Stock that is not simply on a shelf: returns to check, damaged, on the road, left at sites. */
  @Get('away')
  @RequirePermissions('inventory.view')
  away(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const [toCheck, damaged, onRoad, atSites] = await Promise.all([
        tx.stockReturn.count({ where: { status: 'PENDING' } }),
        tx.stockLevel.findMany({ where: { damaged: { gt: 0 } }, include: { item: { select: { id: true, sku: true, name: true, unit: true, avgCost: true } }, warehouse: { select: { id: true, name: true } } } }),
        tx.dispatch.findMany({
          where: { status: 'IN_TRANSIT' }, orderBy: { dispatchedAt: 'asc' },
          include: { project: { select: { id: true, code: true, name: true, city: true } }, warehouse: { select: { name: true } }, lines: { include: { item: { select: { name: true, unit: true } } } } },
        }),
        tx.projectMaterial.findMany({
          where: { leftOnSite: { gt: 0 } },
          include: { item: { select: { id: true, sku: true, name: true, unit: true, avgCost: true } }, project: { select: { id: true, code: true, name: true, city: true, status: true, completedAt: true, warehouseId: true } } },
          orderBy: { project: { createdAt: 'asc' } },
        }),
      ]);
      return plain({ toCheck, damaged, onRoad, atSites });
    });
  }

  @Get('dashboard')
  @RequirePermissions('inventory.view')
  dashboard(@Auth() auth: AuthContext, @Query() f: WhQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureInventoryDefaults(tx, auth.companyId);
      const wh = f.warehouseId ? { warehouseId: f.warehouseId } : {};
      const t0 = today(auth.timezone);
      const dayFrom = dayStart(auth.timezone, t0.toISOString().slice(0, 10));
      const [items, levels, pendingPo, expected, overdue, packing, onRoad, toCheck, moves] = await Promise.all([
        tx.item.findMany({ where: { status: 'ACTIVE' }, select: { id: true, sku: true, name: true, unit: true, minStock: true, reorderQty: true, avgCost: true } }),
        tx.stockLevel.findMany({ where: wh }),
        tx.purchaseOrder.count({ where: { status: 'PENDING_APPROVAL', ...wh } }),
        tx.purchaseOrder.count({ where: { status: { in: ['ORDERED', 'PARTIAL'] }, expectedOn: t0, ...wh } }),
        tx.purchaseOrder.count({ where: { status: { in: ['ORDERED', 'PARTIAL'] }, expectedOn: { lt: t0 }, ...wh } }),
        tx.dispatch.count({ where: { status: { in: ['PACKING', 'READY'] }, ...wh } }),
        tx.dispatch.count({ where: { status: 'IN_TRANSIT', ...wh } }),
        tx.stockReturn.count({ where: { status: 'PENDING', ...wh } }),
        tx.stockMove.findMany({ where: { createdAt: { gte: dayFrom }, type: { notIn: ['RESERVE', 'UNRESERVE'] }, ...wh }, orderBy: { createdAt: 'desc' }, take: 20, include: { item: { select: { name: true, unit: true } }, warehouse: { select: { name: true } }, user: { select: { name: true } }, project: { select: { id: true, code: true } } } }),
      ]);
      const rows = items.map((i) => {
        const mine = levels.filter((l) => l.itemId === i.id);
        const onHand = mine.reduce((a, l) => a + num(l.onHand), 0), reserved = mine.reduce((a, l) => a + num(l.reserved), 0);
        return { ...i, onHand, free: onHand - reserved, min: num(i.minStock), value: onHand * num(i.avgCost) };
      });
      const low = rows.filter((r) => r.free < r.min || r.onHand <= 0).sort((a, b) => a.free - a.min - (b.free - b.min));
      return plain({
        kpis: {
          items: items.length, below: low.length, stockValue: rows.reduce((a, r) => a + r.value, 0),
          pendingPo, expected, overdue, packing, onRoad, toCheck,
        },
        low: low.slice(0, 10), lowTotal: low.length, moves,
      });
    });
  }

  /**
   * What running projects still need that nobody holds for them yet, against free stock and what is on order.
   * A project without a material list counts its accepted quote's products that are linked to stock items.
   */
  @Get('demand')
  @RequirePermissions('inventory.view', 'po.create')
  demand(@Auth() auth: AuthContext, @Query() f: WhQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const projects = await tx.project.findMany({
        where: { status: { in: ['ACTIVE', 'ON_HOLD'] }, ...(f.warehouseId && { OR: [{ warehouseId: f.warehouseId }, { warehouseId: null }] }) },
        select: { id: true, code: true, name: true, boqStatus: true, quoteId: true, materials: { select: { itemId: true, qty: true, reserved: true, dispatched: true } } },
      });
      const quoteIds = projects.filter((p) => p.boqStatus === 'none' && p.quoteId).map((p) => p.quoteId!);
      const quoteLines = quoteIds.length
        ? await tx.quoteItem.findMany({ where: { quoteId: { in: quoteIds }, product: { itemId: { not: null } } }, select: { quoteId: true, qty: true, product: { select: { itemId: true } } } })
        : [];
      const need = new Map<string, { qty: number; projects: Set<string>; fromQuotes: number }>();
      const add = (itemId: string, qty: number, projectId: string, fromQuote: boolean) => {
        if (qty <= 0) return;
        const e = need.get(itemId) ?? { qty: 0, projects: new Set<string>(), fromQuotes: 0 };
        e.qty += qty;
        e.projects.add(projectId);
        if (fromQuote) e.fromQuotes += qty;
        need.set(itemId, e);
      };
      for (const p of projects) {
        if (p.boqStatus !== 'none') for (const m of p.materials) add(m.itemId, num(m.qty) - num(m.reserved) - num(m.dispatched), p.id, false);
        else for (const l of quoteLines.filter((l) => l.quoteId === p.quoteId)) add(l.product!.itemId!, num(l.qty), p.id, true);
      }
      const [items, levels, open] = await Promise.all([
        tx.item.findMany({ where: { status: { not: 'DISCONTINUED' }, ...(f.category && { category: f.category }) } }),
        tx.stockLevel.findMany({ where: f.warehouseId ? { warehouseId: f.warehouseId } : {} }),
        tx.poLine.findMany({ where: { po: { status: { in: ['PENDING_APPROVAL', 'ORDERED', 'PARTIAL'] }, ...(f.warehouseId && { warehouseId: f.warehouseId }) } }, select: { itemId: true, qty: true, received: true } }),
      ]);
      const rows = items.map((i) => {
        const mine = levels.filter((l) => l.itemId === i.id);
        const free = mine.reduce((a, l) => a + num(l.onHand) - num(l.reserved), 0);
        const onOrder = open.filter((l) => l.itemId === i.id).reduce((a, l) => a + num(l.qty) - num(l.received), 0);
        const d = need.get(i.id);
        const forecast = q3(d?.qty ?? 0);
        const min = num(i.minStock);
        const short = Math.max(0, Math.ceil(forecast + min - free - onOrder));
        const moq = num(i.minOrderQty);
        const toBuy = short > 0 ? Math.max(short, Math.ceil(moq)) : 0; // never below what the vendor will sell
        return { id: i.id, sku: i.sku, name: i.name, brand: i.brand, category: i.category, unit: i.unit, avgCost: num(i.avgCost), reorderQty: num(i.reorderQty), minOrderQty: moq || null, gstRate: i.gstRate ? num(i.gstRate) : null, forecast, fromQuotes: q3(d?.fromQuotes ?? 0), projects: d?.projects.size ?? 0, free: q3(free), onOrder: q3(onOrder), min, toBuy };
      }).filter((r) => r.forecast > 0 || r.toBuy > 0).sort((a, b) => b.toBuy - a.toBuy || b.forecast - a.forecast);
      return plain({ rows, projectsCounted: projects.length, withDemand: rows.filter((r) => r.forecast > 0).length, toBuy: rows.filter((r) => r.toBuy > 0).length });
    });
  }

  @Get('reports')
  @RequirePermissions('inventory.view')
  reports(@Auth() auth: AuthContext, @Query() f: ReportQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const wh = f.warehouseId ? { warehouseId: f.warehouseId } : {};
      const range = f.from && f.to ? { createdAt: { gte: dayStart(auth.timezone, f.from), lt: dayStart(auth.timezone, addDay(f.to)) } } : {};
      if (f.kind === 'stock') {
        const levels = await tx.stockLevel.findMany({ where: wh, include: { item: { select: { sku: true, name: true, category: true, unit: true, avgCost: true } }, warehouse: { select: { name: true } } }, orderBy: { item: { name: 'asc' } } });
        const rows = levels.filter((l) => num(l.onHand) || num(l.damaged)).map((l) => ({
          id: l.id, sku: l.item.sku, name: l.item.name, category: l.item.category, unit: l.item.unit, warehouse: l.warehouse.name,
          onHand: num(l.onHand), reserved: num(l.reserved), free: q3(num(l.onHand) - num(l.reserved)), damaged: num(l.damaged), avgCost: num(l.item.avgCost), value: num(l.onHand) * num(l.item.avgCost),
        }));
        return plain({ kind: f.kind, rows, totalValue: rows.reduce((a, r) => a + r.value, 0) });
      }
      if (f.kind === 'movement') {
        const g = await tx.stockMove.groupBy({ by: ['itemId', 'type'], where: { ...wh, ...range }, _sum: { qty: true } });
        const items = await tx.item.findMany({ where: { id: { in: [...new Set(g.map((x) => x.itemId))] } }, select: { id: true, sku: true, name: true, unit: true } });
        const rows = items.map((i) => {
          const t = (type: MoveType) => num(g.find((x) => x.itemId === i.id && x.type === type)?._sum.qty);
          return { ...i, received: t('RECEIPT'), adjusted: t('ADJUSTMENT'), returned: t('RETURN'), transferIn: t('TRANSFER_IN'), transferOut: -t('TRANSFER_OUT'), dispatched: -t('DISPATCH'), damaged: t('DAMAGED'), scrapped: -t('SCRAP') };
        }).sort((a, b) => a.name.localeCompare(b.name));
        return plain({ kind: f.kind, rows });
      }
      if (f.kind === 'purchase') {
        const moves = await tx.stockMove.findMany({ where: { type: 'RECEIPT', ...wh, ...range }, select: { qty: true, unitCost: true, poId: true } });
        const pos = await tx.purchaseOrder.findMany({ where: { id: { in: [...new Set(moves.map((m) => m.poId).filter((x): x is string => !!x))] } }, select: { id: true, vendor: { select: { id: true, name: true } } } });
        const by = new Map<string, { vendor: string; value: number; units: number; orders: Set<string> }>();
        for (const m of moves) {
          const v = pos.find((p) => p.id === m.poId)?.vendor ?? { id: '-', name: 'Unknown' };
          const e = by.get(v.id) ?? { vendor: v.name, value: 0, units: 0, orders: new Set<string>() };
          e.value += num(m.qty) * num(m.unitCost);
          e.units += num(m.qty);
          if (m.poId) e.orders.add(m.poId);
          by.set(v.id, e);
        }
        const placed = await tx.purchaseOrder.aggregate({ where: { status: { in: ['ORDERED', 'PARTIAL', 'RECEIVED'] }, ...wh, ...(range.createdAt && { createdAt: range.createdAt }) }, _sum: { total: true }, _count: true });
        return plain({ kind: f.kind, rows: [...by.entries()].map(([id, e]) => ({ id, vendor: e.vendor, value: e.value, units: q3(e.units), orders: e.orders.size })).sort((a, b) => b.value - a.value), placed: { count: placed._count, total: num(placed._sum.total) } });
      }
      // consumption: sent to sites less what came back usable, by item
      const moves = await tx.stockMove.findMany({ where: { type: { in: ['DISPATCH', 'RETURN'] }, projectId: { not: null }, ...wh, ...range }, select: { itemId: true, type: true, qty: true, unitCost: true, projectId: true } });
      const items = await tx.item.findMany({ where: { id: { in: [...new Set(moves.map((m) => m.itemId))] } }, select: { id: true, sku: true, name: true, unit: true } });
      const rows = items.map((i) => {
        const mine = moves.filter((m) => m.itemId === i.id);
        const sent = -mine.filter((m) => m.type === 'DISPATCH').reduce((a, m) => a + num(m.qty), 0);
        const back = mine.filter((m) => m.type === 'RETURN').reduce((a, m) => a + num(m.qty), 0);
        const value = mine.reduce((a, m) => a - num(m.qty) * num(m.unitCost), 0);
        return { ...i, sent: q3(sent), returned: q3(back), used: q3(sent - back), value, projects: new Set(mine.map((m) => m.projectId)).size };
      }).sort((a, b) => b.value - a.value);
      return plain({ kind: f.kind, rows });
    });
  }

  private async checkRefs(tx: Tx, warehouseId: string, itemId: string) {
    const [w, i] = await Promise.all([tx.warehouse.findUnique({ where: { id: warehouseId } }), tx.item.findUnique({ where: { id: itemId } })]);
    if (!w || !w.active) throw new BadRequestException('Unknown or closed warehouse');
    if (!i) throw new BadRequestException('Unknown item');
  }
}

function addDay(key: string) {
  const d = new Date(key + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
