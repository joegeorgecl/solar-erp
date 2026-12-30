import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ItemStatus, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { ensureInventoryDefaults, UNITS } from './stock';
import { brandsOf, cleanSkuLists, MAX_LIST, pickFromLists } from './sku-lists';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class ItemDto {
  @IsOptional() @IsString() @MaxLength(40) sku?: string; // blank: next number in the item series
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(60) brand?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) category?: string | null;
  @IsString() @MinLength(1) @MaxLength(20) unit: string;
  @IsOptional() @nullable() @IsString() @MaxLength(20) hsn?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) model?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) gstRate?: number | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) minOrderQty?: number | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) barcode?: string | null;
  @IsOptional() @IsBoolean() serialTracked?: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) minStock?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reorderQty?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) avgCost?: number; // only when there is no stock yet
  @IsOptional() @IsIn(['ACTIVE', 'INACTIVE', 'DISCONTINUED']) status?: ItemStatus;
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
}

class ImportDto {
  @IsArray() @ArrayMinSize(1, { message: 'The file has no rows' }) @ArrayMaxSize(2000, { message: 'Import at most 2000 rows at a time' }) @ValidateNested({ each: true }) @Type(() => ItemDto) rows: ItemDto[];
}

export const VENDOR_TYPES = ['Panel trader', 'Inverter trader', 'Manufacturer', 'Distributor', 'Fabricator', 'Service provider', 'Other'];
export const VENDOR_GST_CATEGORIES = ['Registered regular', 'Registered composition', 'Unregistered', 'SEZ', 'Overseas', 'Deemed export', 'UIN holder'];

class VendorDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(80) contactName?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(20) phone?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(120) email?: string | null;
  @IsOptional() @nullable() @Matches(/^[0-9A-Z]{15}$/, { message: 'GSTIN is 15 letters and digits' }) gstin?: string | null;
  @IsOptional() @nullable() @IsIn(VENDOR_GST_CATEGORIES) gstCategory?: string | null;
  @IsOptional() @nullable() @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, { message: 'PAN is 10 letters and digits, like ABCDE1234F' }) pan?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) tdsCategory?: string | null;
  @IsOptional() @nullable() @IsIn(VENDOR_TYPES) companyType?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(40, { each: true }) categories?: string[];
  @IsOptional() @nullable() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) state?: string | null;
  @IsOptional() @nullable() @IsInt() @Min(1) @Max(5) rating?: number | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) notes?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

class BlacklistDto {
  @IsBoolean() blacklisted: boolean;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

class WarehouseDto {
  @IsString() @MinLength(1) @MaxLength(20) code: string;
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) city?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsIn(['warehouse', 'person']) kind?: 'warehouse' | 'person'; // person = field stock someone carries
  @IsOptional() @nullable() @IsUUID() holderId?: string | null;
}

class BrandDto {
  @IsString() @MaxLength(60) name: string;
  @IsArray() @ArrayMaxSize(MAX_LIST) @IsString({ each: true }) @MaxLength(60, { each: true }) categories: string[];
}

class SettingsDto {
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) poApprovalAbove?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LIST) @IsString({ each: true }) @MaxLength(60, { each: true }) itemCategories?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LIST) @ValidateNested({ each: true }) @Type(() => BrandDto) itemBrands?: BrandDto[];
}

class ItemQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() brand?: string;
  @IsOptional() @IsIn(['ACTIVE', 'INACTIVE', 'DISCONTINUED', 'all']) status?: string;
  @IsOptional() @IsIn(['healthy', 'low', 'out']) health?: string;
  @IsOptional() @IsString() warehouseId?: string;
}

const num = (d: Prisma.Decimal | null | undefined) => (d ? d.toNumber() : 0);

/** Items (SKU master), vendors, warehouses and inventory settings. */
@RequireModule('inventory')
@Controller('inv')
export class ItemsController {
  constructor(private prisma: PrismaService) {}

  /** Everything the inventory screens need to fill their pickers. */
  @Get('meta')
  meta(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureInventoryDefaults(tx, auth.companyId);
      const [warehouses, items, vendors, company, projects, people, used] = await Promise.all([
        tx.warehouse.findMany({ orderBy: [{ isDefault: 'desc' }, { kind: 'desc' }, { name: 'asc' }], include: { holder: { select: { id: true, name: true } } } }),
        tx.item.findMany({ where: { status: { not: 'DISCONTINUED' } }, select: { id: true, sku: true, name: true, brand: true, model: true, category: true, unit: true, avgCost: true, gstRate: true, minOrderQty: true, serialTracked: true, status: true }, orderBy: { name: 'asc' } }),
        tx.vendor.findMany({ where: { active: true, blacklisted: false }, select: { id: true, name: true, categories: true }, orderBy: { name: 'asc' } }),
        tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { poApprovalAbove: true, itemCategories: true, itemBrands: true } }),
        // Open projects, for direct-to-site purchase orders.
        tx.project.findMany({ where: { status: { in: ['ACTIVE', 'ON_HOLD'] } }, select: { id: true, code: true, name: true, city: true }, orderBy: { createdAt: 'desc' }, take: 500 }),
        // Who can hold field stock.
        tx.user.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
        // Every category and brand a SKU carries, discontinued ones too, for the list filters.
        tx.item.groupBy({ by: ['category', 'brand'] }),
      ]);
      return plain({
        warehouses, items, vendors, projects, people, units: UNITS, vendorTypes: VENDOR_TYPES, vendorGstCategories: VENDOR_GST_CATEGORIES, poApprovalAbove: company.poApprovalAbove,
        // The company's lists, then anything items still carry from before (shown as "not in the list").
        categories: company.itemCategories,
        brands: brandsOf(company.itemBrands),
        usedCategories: [...new Set(used.map((i) => i.category).filter((c): c is string => !!c))].sort(),
        usedBrands: [...new Set(used.map((i) => i.brand).filter((b): b is string => !!b))].sort(),
      });
    });
  }

  // ── Items ──

  @Get('items')
  @RequirePermissions('inventory.view', 'boq.manage', 'po.create')
  items(@Auth() auth: AuthContext, @Query() f: ItemQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const where: Prisma.ItemWhereInput = {
        ...(f.status !== 'all' && { status: (f.status as ItemStatus) || { not: 'DISCONTINUED' } }),
        ...(f.category && { category: f.category }),
        ...(f.brand && { brand: f.brand }),
        ...(f.q?.trim() && { OR: [{ name: { contains: f.q.trim(), mode: 'insensitive' } }, { sku: { contains: f.q.trim(), mode: 'insensitive' } }, { brand: { contains: f.q.trim(), mode: 'insensitive' } }, { model: { contains: f.q.trim(), mode: 'insensitive' } }, { barcode: { equals: f.q.trim(), mode: 'insensitive' } }] }),
      };
      const [items, levels, onOrder, serials] = await Promise.all([
        tx.item.findMany({ where, orderBy: { name: 'asc' }, include: { _count: { select: { products: true } } } }),
        tx.stockLevel.findMany({ where: f.warehouseId ? { warehouseId: f.warehouseId } : {} }),
        tx.poLine.findMany({ where: { po: { status: { in: ['ORDERED', 'PARTIAL'] }, ...(f.warehouseId && { warehouseId: f.warehouseId }) } }, select: { itemId: true, qty: true, received: true } }),
        tx.itemSerial.groupBy({ by: ['itemId'], where: { status: 'IN_STOCK', ...(f.warehouseId && { warehouseId: f.warehouseId }) }, _count: true }),
      ]);
      const rows = items.map((i) => {
        const mine = levels.filter((l) => l.itemId === i.id);
        const onHand = mine.reduce((a, l) => a + num(l.onHand), 0);
        const reserved = mine.reduce((a, l) => a + num(l.reserved), 0);
        const damaged = mine.reduce((a, l) => a + num(l.damaged), 0);
        const ordered = onOrder.filter((l) => l.itemId === i.id).reduce((a, l) => a + num(l.qty) - num(l.received), 0);
        const min = num(i.minStock); // one figure for the whole company
        const health = onHand <= 0 ? 'out' : onHand - reserved < min ? 'low' : 'healthy';
        const { _count, ...rest } = i;
        return { ...rest, onHand, reserved, free: onHand - reserved, damaged, onOrder: ordered, value: onHand * num(i.avgCost), health, linkedProducts: _count.products, serialsInStock: i.serialTracked ? serials.find((x) => x.itemId === i.id)?._count ?? 0 : null };
      });
      return plain(f.health ? rows.filter((r) => r.health === f.health) : rows);
    });
  }

  @Post('items')
  @RequirePermissions('items.manage')
  createItem(@Auth() auth: AuthContext, @Body() dto: ItemDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const sku = dto.sku?.trim().toUpperCase() || (await nextCode(tx, auth.companyId, 'item', auth.timezone));
      if (await tx.item.findFirst({ where: { sku } })) throw new BadRequestException(`Item code ${sku} is taken`);
      if (dto.barcode?.trim()) await this.barcodeFree(tx, dto.barcode.trim());
      Object.assign(dto, pickFromLists(await this.lists(tx, auth.companyId), dto));
      return plain(await tx.item.create({ data: { companyId: auth.companyId, sku, ...this.fields(dto), avgCost: dto.avgCost ?? 0 } }));
    });
  }

  @Patch('items/:id')
  @RequirePermissions('items.manage')
  updateItem(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const item = await tx.item.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      const sku = dto.sku?.trim().toUpperCase() || item.sku;
      if (sku !== item.sku && (await tx.item.findFirst({ where: { sku } }))) throw new BadRequestException(`Item code ${sku} is taken`);
      if (dto.barcode?.trim()) await this.barcodeFree(tx, dto.barcode.trim(), id);
      Object.assign(dto, pickFromLists(await this.lists(tx, auth.companyId), dto, item));
      // The average cost is kept by receipts once stock exists; it can only be typed in for an item never stocked.
      const stocked = await tx.stockMove.count({ where: { itemId: id } });
      if (dto.avgCost !== undefined && stocked && dto.avgCost !== item.avgCost.toNumber()) throw new BadRequestException('The average cost comes from purchases once an item has moved. Use a stock adjustment with a cost instead.');
      return plain(await tx.item.update({ where: { id }, data: { sku, ...this.fields(dto), ...(!stocked && dto.avgCost !== undefined && { avgCost: dto.avgCost }) } }));
    });
  }

  /** One item: stock per warehouse, where it is held for projects, and its latest movements. */
  @Get('items/:id')
  @RequirePermissions('inventory.view', 'boq.manage', 'po.create')
  item(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const item = await tx.item.findUnique({ where: { id }, include: { products: { select: { id: true, name: true } } } });
      if (!item) throw new NotFoundException('Item not found');
      const [stock, moves, held, serials] = await Promise.all([
        tx.stockLevel.findMany({ where: { itemId: id }, include: { warehouse: { select: { id: true, name: true } } } }),
        tx.stockMove.findMany({ where: { itemId: id }, orderBy: { createdAt: 'desc' }, take: 100, include: { warehouse: { select: { name: true } }, user: { select: { name: true } }, project: { select: { id: true, code: true, name: true } } } }),
        tx.projectMaterial.findMany({ where: { itemId: id, reserved: { gt: 0 } }, include: { project: { select: { id: true, code: true, name: true } } } }),
        tx.itemSerial.groupBy({ by: ['status'], where: { itemId: id }, _count: true }),
      ]);
      return plain({ item, stock, moves, held, serials: Object.fromEntries(serials.map((x) => [x.status, x._count])) });
    });
  }

  /**
   * Adds or updates many SKUs from a spreadsheet, matched on the SKU code. All rows are checked
   * first and nothing is saved if any row is wrong. The average cost is only taken for items never stocked.
   */
  @Post('items/import')
  @RequirePermissions('items.manage')
  importItems(@Auth() auth: AuthContext, @Body() dto: ImportDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const errors: string[] = [];
      const seen = new Map<string, number>();
      const codes = new Set<string>();
      dto.rows.forEach((r, i) => {
        const sku = r.sku?.trim().toUpperCase();
        const row = `Row ${i + 2}`; // row 1 is the header
        if (!sku) errors.push(`${row}: the SKU code is empty`);
        else if (seen.has(sku)) errors.push(`${row}: ${sku} is also on row ${seen.get(sku)! + 2}`);
        else seen.set(sku, i);
        if (r.barcode?.trim()) {
          const b = r.barcode.trim().toLowerCase();
          if (codes.has(b)) errors.push(`${row}: barcode ${r.barcode.trim()} is used twice in the file`);
          codes.add(b);
        }
      });
      if (errors.length) throw new BadRequestException(errors.slice(0, 20));
      const existing = await tx.item.findMany({ where: { sku: { in: [...seen.keys()] } } });
      const byCode = new Map(existing.map((i) => [i.sku, i]));
      const stocked = new Set((await tx.stockMove.groupBy({ by: ['itemId'], where: { itemId: { in: existing.map((i) => i.id) } } })).map((m) => m.itemId));
      for (const [i, r] of dto.rows.entries()) {
        if (!r.barcode?.trim()) continue;
        const other = await tx.item.findFirst({ where: { barcode: { equals: r.barcode.trim(), mode: 'insensitive' }, sku: { not: r.sku!.trim().toUpperCase() } }, select: { sku: true } });
        if (other && !seen.has(other.sku)) errors.push(`Row ${i + 2}: barcode ${r.barcode.trim()} belongs to ${other.sku}`);
      }
      const lists = await this.lists(tx, auth.companyId);
      for (const [i, r] of dto.rows.entries()) {
        try { Object.assign(r, pickFromLists(lists, r, byCode.get(r.sku!.trim().toUpperCase()))); }
        catch (e) { errors.push(`Row ${i + 2}: ${(e as Error).message}`); }
      }
      if (errors.length) throw new BadRequestException(errors.slice(0, 20));
      let created = 0, updated = 0, costKept = 0;
      for (const r of dto.rows) {
        const sku = r.sku!.trim().toUpperCase();
        const old = byCode.get(sku);
        if (!old) {
          await tx.item.create({ data: { companyId: auth.companyId, sku, ...this.fields(r), avgCost: r.avgCost ?? 0 } });
          created++;
        } else {
          const canCost = !stocked.has(old.id);
          if (r.avgCost !== undefined && !canCost && r.avgCost !== old.avgCost.toNumber()) costKept++;
          // Columns left out of the file keep what the SKU has now.
          const given = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as Partial<ItemDto>;
          const merged: ItemDto = {
            name: old.name, unit: old.unit, brand: old.brand, category: old.category, hsn: old.hsn, model: old.model, gstRate: old.gstRate?.toNumber() ?? null,
            minOrderQty: old.minOrderQty?.toNumber() ?? null, barcode: old.barcode, serialTracked: old.serialTracked, minStock: old.minStock.toNumber(),
            reorderQty: old.reorderQty.toNumber(), status: old.status, notes: old.notes, ...given,
          };
          await tx.item.update({ where: { id: old.id }, data: { ...this.fields(merged), ...(canCost && r.avgCost !== undefined && { avgCost: r.avgCost }) } });
          updated++;
        }
      }
      return { created, updated, costKept };
    });
  }

  private lists(tx: Tx, companyId: string) {
    return tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { itemCategories: true, itemBrands: true } });
  }

  private async barcodeFree(tx: Tx, barcode: string, notId?: string) {
    const other = await tx.item.findFirst({ where: { barcode: { equals: barcode, mode: 'insensitive' }, ...(notId && { id: { not: notId } }) }, select: { sku: true, name: true } });
    if (other) throw new BadRequestException(`This barcode is already on ${other.name} (${other.sku})`);
  }

  private fields(dto: ItemDto) {
    return {
      name: dto.name.trim(), brand: dto.brand?.trim() || null, category: dto.category?.trim() || null, unit: dto.unit.trim(), hsn: dto.hsn?.trim() || null,
      model: dto.model?.trim() || null, gstRate: dto.gstRate ?? null, minOrderQty: dto.minOrderQty || null, barcode: dto.barcode?.trim() || null, serialTracked: !!dto.serialTracked,
      minStock: dto.minStock ?? 0, reorderQty: dto.reorderQty ?? 0, status: dto.status ?? 'ACTIVE', notes: dto.notes?.trim() || null,
    };
  }

  // ── Vendors ──

  @Get('vendors')
  @RequirePermissions('inventory.view', 'po.create', 'items.manage')
  vendors(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const vendors = await tx.vendor.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });
      const pos = await tx.purchaseOrder.groupBy({ by: ['vendorId'], where: { status: { in: ['ORDERED', 'PARTIAL', 'RECEIVED'] } }, _count: true, _sum: { total: true }, _max: { createdAt: true } });
      const open = await tx.purchaseOrder.groupBy({ by: ['vendorId'], where: { status: { in: ['PENDING_APPROVAL', 'ORDERED', 'PARTIAL'] } }, _count: true });
      return plain(vendors.map((v) => {
        const p = pos.find((x) => x.vendorId === v.id);
        return { ...v, orders: p?._count ?? 0, purchased: p?._sum.total ?? 0, lastOrder: p?._max.createdAt ?? null, openOrders: open.find((x) => x.vendorId === v.id)?._count ?? 0 };
      }));
    });
  }

  @Post('vendors')
  @RequirePermissions('items.manage', 'po.create')
  createVendor(@Auth() auth: AuthContext, @Body() dto: VendorDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (await tx.vendor.findFirst({ where: { name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A vendor with this name exists');
      return tx.vendor.create({ data: { companyId: auth.companyId, ...this.vendorFields(dto) } });
    });
  }

  @Patch('vendors/:id')
  @RequirePermissions('items.manage', 'po.create')
  updateVendor(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VendorDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.vendor.findUnique({ where: { id } }))) throw new NotFoundException('Vendor not found');
      if (await tx.vendor.findFirst({ where: { id: { not: id }, name: { equals: dto.name.trim(), mode: 'insensitive' } } })) throw new BadRequestException('A vendor with this name exists');
      return tx.vendor.update({ where: { id }, data: this.vendorFields(dto) });
    });
  }

  /** Blacklisted vendors stay on old orders but can't get new ones. */
  @Post('vendors/:id/blacklist')
  @RequirePermissions('items.manage')
  blacklist(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BlacklistDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.vendor.findUnique({ where: { id } }))) throw new NotFoundException('Vendor not found');
      if (dto.blacklisted && (dto.reason?.trim().length ?? 0) < 3) throw new BadRequestException('Say why this vendor is blacklisted');
      return tx.vendor.update({ where: { id }, data: { blacklisted: dto.blacklisted, blacklistReason: dto.blacklisted ? `${dto.reason!.trim()} (${auth.name})` : null } });
    });
  }

  private vendorFields(dto: VendorDto) {
    return {
      name: dto.name.trim(), contactName: dto.contactName?.trim() || null, phone: dto.phone?.trim() || null, email: dto.email?.trim() || null,
      gstin: dto.gstin || null, gstCategory: dto.gstCategory || null, pan: dto.pan || null, tdsCategory: dto.tdsCategory?.trim() || null,
      companyType: dto.companyType || null, categories: [...new Set((dto.categories ?? []).map((c) => c.trim()).filter(Boolean))],
      address: dto.address?.trim() || null, city: dto.city?.trim() || null, state: dto.state?.trim() || null, rating: dto.rating ?? null,
      notes: dto.notes?.trim() || null, active: dto.active ?? true,
    };
  }

  // ── Warehouses and settings ──

  @Post('warehouses')
  @RequirePermissions('inventory.settings')
  createWarehouse(@Auth() auth: AuthContext, @Body() dto: WarehouseDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const code = dto.code.trim().toUpperCase();
      if (await tx.warehouse.findFirst({ where: { code } })) throw new BadRequestException(`Warehouse code ${code} is taken`);
      const holderId = await this.checkHolder(tx, dto.kind ?? 'warehouse', dto.holderId);
      if (dto.isDefault && holderId) throw new BadRequestException("A person's field stock cannot be the default warehouse");
      if (dto.isDefault) await tx.warehouse.updateMany({ data: { isDefault: false } });
      return tx.warehouse.create({ data: { companyId: auth.companyId, code, name: dto.name.trim(), address: dto.address?.trim() || null, city: dto.city?.trim() || null, isDefault: !!dto.isDefault, active: true, kind: holderId ? 'person' : 'warehouse', holderId } });
    });
  }

  @Patch('warehouses/:id')
  @RequirePermissions('inventory.settings')
  updateWarehouse(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WarehouseDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const w = await tx.warehouse.findUnique({ where: { id } });
      if (!w) throw new NotFoundException('Warehouse not found');
      const code = dto.code.trim().toUpperCase();
      if (code !== w.code && (await tx.warehouse.findFirst({ where: { code } }))) throw new BadRequestException(`Warehouse code ${code} is taken`);
      if (w.isDefault && dto.isDefault === false) throw new BadRequestException('Make another warehouse the default instead');
      if (dto.active === false) {
        if (w.isDefault) throw new BadRequestException('The default warehouse cannot be closed');
        if (await this.holdsStock(tx, id)) throw new BadRequestException('This warehouse still holds stock. Move it out first.');
      }
      const kind = dto.kind ?? w.kind;
      const holderId = await this.checkHolder(tx, kind, dto.holderId === undefined ? w.holderId : dto.holderId);
      if (kind !== w.kind && (await this.holdsStock(tx, id))) throw new BadRequestException('Empty it before switching between a warehouse and field stock');
      if ((dto.isDefault || w.isDefault) && holderId) throw new BadRequestException("A person's field stock cannot be the default warehouse");
      if (dto.isDefault) await tx.warehouse.updateMany({ where: { id: { not: id } }, data: { isDefault: false } });
      return tx.warehouse.update({ where: { id }, data: { code, name: dto.name.trim(), address: dto.address?.trim() || null, city: dto.city?.trim() || null, isDefault: dto.isDefault ?? w.isDefault, active: dto.isDefault ? true : dto.active ?? w.active, kind: holderId ? 'person' : 'warehouse', holderId } });
    });
  }

  @Patch('settings')
  @RequirePermissions('inventory.settings')
  async settings(@Auth() auth: AuthContext, @Body() dto: SettingsDto) {
    // The company row is not writable by the tenant role; this touches only the caller's own company.
    const lists = dto.itemCategories || dto.itemBrands ? await this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { itemCategories: true, itemBrands: true } }) : null;
    return plain(await this.prisma.admin.company.update({
      where: { id: auth.companyId },
      data: {
        ...(dto.poApprovalAbove !== undefined && { poApprovalAbove: dto.poApprovalAbove }),
        ...(lists && cleanSkuLists(dto.itemCategories ?? lists.itemCategories, dto.itemBrands ?? brandsOf(lists.itemBrands))),
      },
      select: { poApprovalAbove: true, itemCategories: true, itemBrands: true },
    }));
  }

  /** Field stock needs the active person who carries it; a plain warehouse has nobody. */
  private async checkHolder(tx: Prisma.TransactionClient, kind: string, holderId: string | null | undefined) {
    if (kind !== 'person') return null;
    if (!holderId) throw new BadRequestException('Field stock needs the person who carries it');
    if (!(await tx.user.findFirst({ where: { id: holderId, status: 'ACTIVE' } }))) throw new BadRequestException('That person is not an active user');
    return holderId;
  }

  private async holdsStock(tx: Tx, warehouseId: string) {
    return !!(await tx.stockLevel.count({ where: { warehouseId, OR: [{ onHand: { not: 0 } }, { damaged: { not: 0 } }] } }));
  }
}
