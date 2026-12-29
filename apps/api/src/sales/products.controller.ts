import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { dayKey } from '../common/dates';
import { audit, ensureIds } from '../company/helpers';
import { PrismaService, Tx } from '../prisma/prisma.service';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

class ProductDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(60) sku?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) category?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(20) unit?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) price: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate?: number;
  @IsOptional() @nullable() @IsString() @MaxLength(20) hsn?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) segment?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(40) systemType?: string | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) capacityKw?: number | null;
  @IsOptional() @IsBoolean() active?: boolean;
  /** PANEL / INVERTER / BATTERY: lets sales pick it as part of a lead's system. */
  @IsOptional() @nullable() @IsIn(['PANEL', 'INVERTER', 'BATTERY']) kind?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) brand?: string | null;
  @IsOptional() @nullable() @IsUUID() itemId?: string | null; // the stock item this product draws (inventory)
}

class ProductQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsIn(['PANEL', 'INVERTER', 'BATTERY']) kind?: string;
  @IsOptional() @IsString() active?: string; // "all" to include hidden ones
}

/** The price book. Everyone who makes quotes can read it; changing it needs products.manage. */
@RequireModule('sales')
@Controller('sales/products')
export class ProductsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: ProductQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const where: Prisma.ProductWhereInput = {
        ...(q.active !== 'all' && { active: true }),
        ...(q.category && { category: q.category }),
        ...(q.kind && { kind: q.kind }),
        ...(q.q?.trim() && {
          OR: [
            { name: { contains: q.q.trim(), mode: 'insensitive' } },
            { sku: { contains: q.q.trim(), mode: 'insensitive' } },
            { category: { contains: q.q.trim(), mode: 'insensitive' } },
            { brand: { contains: q.q.trim(), mode: 'insensitive' } },
          ],
        }),
      };
      const [items, categories] = await Promise.all([
        tx.product.findMany({ where, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: 1000 }),
        tx.product.findMany({ where: { category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
      ]);
      const book = await currentBook(tx, auth.timezone);
      const prices = new Map(book?.items.map((i) => [i.productId, i]) ?? []);
      return {
        items: plain(items.map((p) => {
          const b = prices.get(p.id);
          return { ...p, listPrice: b ? b.listPrice : p.price, floorPrice: b?.floorPrice ?? null };
        })),
        categories: categories.map((c) => c.category!),
        book: book && { id: book.id, name: book.name, validFrom: book.validFrom, validTo: book.validTo },
      };
    });
  }

  @Post()
  @RequirePermissions('products.manage')
  create(@Auth() auth: AuthContext, @Body() dto: ProductDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.product.create({ data: { companyId: auth.companyId, ...(await this.checked(tx, dto)) } as Prisma.ProductUncheckedCreateInput });
      await audit(tx, auth, 'product.create', 'product', p.id, { name: p.name });
      // A new product joins the price book in force today at its own price.
      const book = await currentBook(tx, auth.timezone);
      if (book) await tx.priceBookItem.create({ data: { companyId: auth.companyId, priceBookId: book.id, productId: p.id, listPrice: dto.price } });
      return plain(p);
    });
  }

  @Patch(':id')
  @RequirePermissions('products.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const before = await tx.product.findUniqueOrThrow({ where: { id } });
      const p = await tx.product.update({ where: { id }, data: (await this.checked(tx, dto)) });
      // Changing the price here changes it in today's price book too, so the two never disagree.
      if (before.price.toNumber() !== dto.price) {
        const book = await currentBook(tx, auth.timezone);
        if (book) {
          await tx.priceBookItem.upsert({
            where: { priceBookId_productId: { priceBookId: book.id, productId: id } },
            create: { companyId: auth.companyId, priceBookId: book.id, productId: id, listPrice: dto.price },
            update: { listPrice: dto.price },
          });
        }
      }
      await audit(tx, auth, 'product.update', 'product', id, { name: p.name, price: dto.price });
      return plain(p);
    });
  }

  private async checked(tx: Tx, dto: ProductDto) {
    if (dto.itemId && !(await tx.item.findUnique({ where: { id: dto.itemId } }))) throw new BadRequestException('Unknown stock item');
    return this.clean(dto);
  }

  private clean(dto: ProductDto) {
    const t = (v?: string | null) => (v == null ? v : v.trim() || null);
    return {
      name: dto.name.trim(),
      sku: t(dto.sku),
      category: t(dto.category),
      description: t(dto.description),
      unit: dto.unit?.trim() || 'Nos',
      price: dto.price,
      taxRate: dto.taxRate ?? 18,
      hsn: t(dto.hsn),
      ...(dto.segment !== undefined && { segment: t(dto.segment) }),
      ...(dto.systemType !== undefined && { systemType: t(dto.systemType) }),
      ...(dto.capacityKw !== undefined && { capacityKw: dto.capacityKw }),
      ...(dto.active !== undefined && { active: dto.active }),
      ...(dto.kind !== undefined && { kind: dto.kind }),
      ...(dto.brand !== undefined && { brand: t(dto.brand) }),
      ...(dto.itemId !== undefined && { itemId: dto.itemId }),
    };
  }
}

// ── Price books: dated versions of the price list ──

/** The price book in force today: the newest active book whose dates cover today. */
export async function currentBook(tx: Tx, tz: string) {
  const today = new Date(dayKey(tz, new Date()) + 'T00:00:00Z');
  return tx.priceBook.findFirst({
    where: { status: 'ACTIVE', validFrom: { lte: today }, OR: [{ validTo: null }, { validTo: { gte: today } }] },
    orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }],
    include: { items: true },
  });
}

class BookDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsDateString() validFrom: string;
  @IsOptional() @nullable() @IsDateString() validTo?: string | null;
}

class BookItemDto {
  @IsUUID() productId: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) listPrice: number;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) floorPrice?: number | null;
}

class BookItemsDto {
  @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => BookItemDto) items: BookItemDto[];
}

class StatusDto {
  @IsIn(['DRAFT', 'ACTIVE', 'ARCHIVED']) status: string;
}

@RequireModule('sales')
@Controller('sales/price-books')
export class PriceBooksController {
  constructor(private prisma: PrismaService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const [books, current] = await Promise.all([
        tx.priceBook.findMany({ orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }], include: { _count: { select: { items: true } } } }),
        currentBook(tx, auth.timezone),
      ]);
      return { items: books.map(({ _count, ...b }) => ({ ...b, itemCount: _count.items, current: b.id === current?.id })) };
    });
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const book = await tx.priceBook.findUnique({ where: { id }, include: { items: true } });
      if (!book) throw new NotFoundException('Price book not found');
      return plain(book);
    });
  }

  @Post()
  @RequirePermissions('products.manage')
  create(@Auth() auth: AuthContext, @Body() dto: BookDto, @Query('copyFrom') copyFrom?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      this.checkDates(dto);
      const book = await tx.priceBook.create({ data: { companyId: auth.companyId, ...this.fields(dto) } });
      // A new version usually starts as a copy of the current one.
      if (copyFrom) {
        const src = await tx.priceBook.findUnique({ where: { id: copyFrom }, include: { items: true } });
        if (!src) throw new NotFoundException('Price book to copy not found');
        await tx.priceBookItem.createMany({
          data: src.items.map((i) => ({ companyId: auth.companyId, priceBookId: book.id, productId: i.productId, listPrice: i.listPrice, floorPrice: i.floorPrice })),
        });
      }
      await audit(tx, auth, 'pricebook.create', 'price_book', book.id, { name: book.name, copyFrom });
      return book;
    });
  }

  @Patch(':id')
  @RequirePermissions('products.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BookDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      this.checkDates(dto);
      return tx.priceBook.update({ where: { id }, data: this.fields(dto) });
    });
  }

  @Post(':id/status')
  @RequirePermissions('products.manage')
  setStatus(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const b = await tx.priceBook.update({ where: { id }, data: { status: dto.status } });
      await audit(tx, auth, 'pricebook.status', 'price_book', id, { name: b.name, status: dto.status });
      return b;
    });
  }

  /** Replace the prices in a book. Products left out are removed from it. */
  @Post(':id/items')
  @RequirePermissions('products.manage')
  setItems(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BookItemsDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const book = await tx.priceBook.findUnique({ where: { id } });
      if (!book) throw new NotFoundException('Price book not found');
      const ids = dto.items.map((i) => i.productId);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('A product is listed twice');
      await ensureIds(tx.product, ids, 'product');
      const bad = dto.items.find((i) => i.floorPrice != null && i.floorPrice > i.listPrice);
      if (bad) throw new BadRequestException('A floor price cannot be higher than the list price');
      await tx.priceBookItem.deleteMany({ where: { priceBookId: id } });
      await tx.priceBookItem.createMany({
        data: dto.items.map((i) => ({ companyId: auth.companyId, priceBookId: id, productId: i.productId, listPrice: i.listPrice, floorPrice: i.floorPrice ?? null })),
      });
      await audit(tx, auth, 'pricebook.prices', 'price_book', id, { name: book.name, items: dto.items.length });
      return { ok: true, items: dto.items.length };
    });
  }

  private checkDates(dto: BookDto) {
    if (dto.validTo && dto.validTo < dto.validFrom) throw new BadRequestException('"Valid to" must be on or after "valid from"');
  }

  private fields(dto: BookDto) {
    return { name: dto.name.trim(), validFrom: new Date(dto.validFrom.slice(0, 10) + 'T00:00:00Z'), validTo: dto.validTo ? new Date(dto.validTo.slice(0, 10) + 'T00:00:00Z') : null };
  }
}
