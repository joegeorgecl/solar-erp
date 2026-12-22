import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { audit } from '../company/helpers';
import { PrismaService } from '../prisma/prisma.service';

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
  @IsOptional() @IsBoolean() active?: boolean;
}

class ProductQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() category?: string;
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
        ...(q.q?.trim() && {
          OR: [
            { name: { contains: q.q.trim(), mode: 'insensitive' } },
            { sku: { contains: q.q.trim(), mode: 'insensitive' } },
            { category: { contains: q.q.trim(), mode: 'insensitive' } },
          ],
        }),
      };
      const [items, categories] = await Promise.all([
        tx.product.findMany({ where, orderBy: [{ category: 'asc' }, { name: 'asc' }], take: 1000 }),
        tx.product.findMany({ where: { category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
      ]);
      return { items: plain(items), categories: categories.map((c) => c.category!) };
    });
  }

  @Post()
  @RequirePermissions('products.manage')
  create(@Auth() auth: AuthContext, @Body() dto: ProductDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.product.create({ data: { companyId: auth.companyId, ...this.clean(dto) } as Prisma.ProductUncheckedCreateInput });
      await audit(tx, auth, 'product.create', 'product', p.id, { name: p.name });
      return plain(p);
    });
  }

  @Patch(':id')
  @RequirePermissions('products.manage')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.product.update({ where: { id }, data: this.clean(dto) });
      await audit(tx, auth, 'product.update', 'product', id, { name: p.name, price: dto.price });
      return plain(p);
    });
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
      ...(dto.active !== undefined && { active: dto.active }),
    };
  }
}
