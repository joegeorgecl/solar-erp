import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { Prisma, SerialStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

const STATUSES = ['IN_STOCK', 'DISPATCHED', 'RETURNED', 'DAMAGED', 'WRITTEN_OFF'];

class SerialQuery {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsIn(STATUSES) status?: SerialStatus;
}

class FixDto {
  @IsIn(STATUSES) status: SerialStatus;
  @ValidateIf((o) => o.status === 'IN_STOCK' || o.status === 'DAMAGED' || o.status === 'RETURNED') @IsUUID() warehouseId?: string;
  @IsString() @MinLength(3) @MaxLength(300) note: string; // why it was corrected by hand
}

/** Where each serial-numbered unit is: which warehouse, or which project site it went to. */
@RequireModule('inventory')
@Controller('inv/serials')
export class SerialsController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('inventory.view', 'dispatch.manage', 'projects.view_all')
  list(@Auth() auth: AuthContext, @Query() f: SerialQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const q = f.q?.trim();
      const where: Prisma.ItemSerialWhereInput = {
        ...(f.itemId && { itemId: f.itemId }), ...(f.projectId && { projectId: f.projectId }), ...(f.warehouseId && { warehouseId: f.warehouseId }), ...(f.status && { status: f.status }),
        ...(q && { OR: [{ serial: { contains: q, mode: 'insensitive' } }, { item: { name: { contains: q, mode: 'insensitive' } } }, { item: { sku: { contains: q, mode: 'insensitive' } } }] }),
      };
      const [items, total] = await Promise.all([
        tx.itemSerial.findMany({
          where, orderBy: [{ updatedAt: 'desc' }], take: 500,
          include: {
            item: { select: { id: true, sku: true, name: true, brand: true } }, warehouse: { select: { name: true } },
            project: { select: { id: true, code: true, name: true, city: true } }, po: { select: { id: true, number: true } }, dispatch: { select: { id: true, number: true } },
          },
        }),
        tx.itemSerial.count({ where }),
      ]);
      return { items, total };
    });
  }

  /** A correction by hand (a unit found, lost or mislabelled). Stock quantities are not touched: adjust those separately. */
  @Patch(':id')
  @RequirePermissions('stock.adjust')
  fix(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FixDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const s = await tx.itemSerial.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Serial not found');
      const atWarehouse = dto.status === 'IN_STOCK' || dto.status === 'DAMAGED' || dto.status === 'RETURNED';
      if (atWarehouse && !(await tx.warehouse.findUnique({ where: { id: dto.warehouseId! } }))) throw new BadRequestException('Unknown warehouse');
      if (dto.status === 'DISPATCHED' && !s.projectId) throw new BadRequestException('Send it to a site with a dispatch instead');
      return tx.itemSerial.update({
        where: { id },
        data: { status: dto.status, warehouseId: atWarehouse ? dto.warehouseId : null, note: `${dto.note.trim()} (${auth.name ?? 'corrected'})`, ...(dto.status === 'IN_STOCK' && { projectId: null, dispatchId: null }) },
      });
    });
  }
}
