import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { event } from '../ops/workflow';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ROUTE_STATUS = ['DRAFT', 'LOCKED', 'DISPATCHING', 'DONE', 'CANCELLED'] as const;
type RouteStatus = (typeof ROUTE_STATUS)[number];

class VehicleDto {
  @IsString() @MinLength(2) @MaxLength(20) number: string;
  @IsOptional() @nullable() @IsString() @MaxLength(40) kind?: string | null;
  @IsOptional() @nullable() @IsInt() @Min(0) @Max(100000) capacityKg?: number | null;
  @IsOptional() @IsBoolean() owned?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

class DriverDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsOptional() @nullable() @Matches(/^[0-9+ -]{10,15}$/, { message: 'Phone should be 10 to 15 digits' }) phone?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(30) licenceNo?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

class RouteDto {
  @Matches(DATE) date: string;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @nullable() @IsUUID() vehicleId?: string | null;
  @IsOptional() @nullable() @IsUUID() driverId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
}

class RouteEditDto {
  @IsOptional() @Matches(DATE) date?: string;
  @IsOptional() @nullable() @IsUUID() regionId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(60) district?: string | null;
  @IsOptional() @nullable() @IsUUID() vehicleId?: string | null;
  @IsOptional() @nullable() @IsUUID() driverId?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
}

class StopsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('4', { each: true }) add?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('4', { each: true }) remove?: string[];
}

class RouteStatusDto {
  @IsIn(ROUTE_STATUS) to: RouteStatus;
}

class RouteQuery {
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @IsIn([...ROUTE_STATUS, 'open', 'all']) status?: string;
}

const day = (s: string) => new Date(s + 'T00:00:00Z');
const stopInclude = {
  project: { select: { id: true, code: true, name: true, city: true, district: true, address: true, phone: true } },
  lines: { select: { id: true, qty: true, shortQty: true, shortOutcome: true, item: { select: { name: true, unit: true } } } },
} satisfies Prisma.DispatchInclude;

/**
 * Deliveries: vehicles and drivers, and delivery routes (one vehicle's trip on a day, carrying
 * several dispatches). Also the shortages to settle after drops.
 */
@RequireModule('inventory')
@Controller('inv')
export class DeliveryController {
  constructor(private prisma: PrismaService) {}

  // ── Vehicles & drivers ──

  @Get('fleet')
  @RequirePermissions('inventory.view', 'dispatch.manage', 'delivery.manage')
  fleet(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const [vehicles, drivers] = await Promise.all([
        tx.vehicle.findMany({ orderBy: [{ active: 'desc' }, { number: 'asc' }], include: { _count: { select: { routes: true } } } }),
        tx.driver.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], include: { _count: { select: { routes: true } } } }),
      ]);
      return { vehicles, drivers };
    });
  }

  @Post('vehicles')
  @RequirePermissions('delivery.manage')
  addVehicle(@Auth() auth: AuthContext, @Body() dto: VehicleDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const number = this.regNo(dto.number);
      if (await tx.vehicle.findFirst({ where: { number } })) throw new BadRequestException(`${number} is already added`);
      return tx.vehicle.create({ data: { companyId: auth.companyId, number, kind: dto.kind?.trim() || null, capacityKg: dto.capacityKg ?? null, owned: dto.owned ?? true, active: true } });
    });
  }

  @Patch('vehicles/:id')
  @RequirePermissions('delivery.manage')
  editVehicle(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VehicleDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.vehicle.findUnique({ where: { id } }))) throw new NotFoundException('Vehicle not found');
      const number = this.regNo(dto.number);
      if (await tx.vehicle.findFirst({ where: { number, id: { not: id } } })) throw new BadRequestException(`${number} is already added`);
      return tx.vehicle.update({ where: { id }, data: { number, kind: dto.kind?.trim() || null, capacityKg: dto.capacityKg ?? null, owned: dto.owned, active: dto.active } });
    });
  }

  @Post('drivers')
  @RequirePermissions('delivery.manage')
  addDriver(@Auth() auth: AuthContext, @Body() dto: DriverDto) {
    return this.prisma.tenant(auth.companyId, (tx) => tx.driver.create({ data: { companyId: auth.companyId, name: dto.name.trim(), phone: dto.phone?.trim() || null, licenceNo: dto.licenceNo?.trim().toUpperCase() || null, active: true } }));
  }

  @Patch('drivers/:id')
  @RequirePermissions('delivery.manage')
  editDriver(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!(await tx.driver.findUnique({ where: { id } }))) throw new NotFoundException('Driver not found');
      return tx.driver.update({ where: { id }, data: { name: dto.name.trim(), phone: dto.phone?.trim() || null, licenceNo: dto.licenceNo?.trim().toUpperCase() || null, active: dto.active } });
    });
  }

  // ── Routes ──

  /** Routes in a date range, and the dispatches still waiting for a route (to plan the next trips). */
  @Get('routes')
  @RequirePermissions('inventory.view', 'dispatch.manage', 'delivery.manage')
  routes(@Auth() auth: AuthContext, @Query() q: RouteQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const status = q.status === 'open' || !q.status ? { status: { in: ['DRAFT', 'LOCKED', 'DISPATCHING'] } } : q.status === 'all' ? {} : { status: q.status };
      const [items, unrouted] = await Promise.all([
        tx.deliveryRoute.findMany({
          where: { ...status, ...((q.from || q.to) && { date: { ...(q.from && { gte: day(q.from) }), ...(q.to && { lte: day(q.to) }) } }) },
          include: { region: { select: { id: true, name: true } }, vehicle: true, driver: true, dispatches: { include: stopInclude, orderBy: { createdAt: 'asc' } } },
          orderBy: [{ date: 'asc' }, { number: 'asc' }], take: 200,
        }),
        tx.dispatch.findMany({
          where: { routeId: null, status: { in: ['PACKING', 'READY'] }, mode: 'vehicle' },
          include: stopInclude, orderBy: [{ scheduledOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        }),
      ]);
      return plain({ items: items.map((r) => this.summary(r)), unrouted });
    });
  }

  @Get('routes/:id')
  @RequirePermissions('inventory.view', 'dispatch.manage', 'delivery.manage')
  route(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.deliveryRoute.findUnique({ where: { id }, include: { region: { select: { id: true, name: true } }, vehicle: true, driver: true, dispatches: { include: stopInclude, orderBy: { createdAt: 'asc' } } } });
      if (!r) throw new NotFoundException('Route not found');
      return plain(this.summary(r));
    });
  }

  @Post('routes')
  @RequirePermissions('delivery.manage')
  createRoute(@Auth() auth: AuthContext, @Body() dto: RouteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRefs(tx, dto);
      return tx.deliveryRoute.create({
        data: {
          companyId: auth.companyId, number: await nextCode(tx, auth.companyId, 'route', auth.timezone), date: day(dto.date), regionId: dto.regionId ?? null, district: dto.district?.trim() || null,
          vehicleId: dto.vehicleId ?? null, driverId: dto.driverId ?? null, note: dto.note?.trim() || null, createdById: auth.id,
        },
      });
    });
  }

  @Patch('routes/:id')
  @RequirePermissions('delivery.manage')
  editRoute(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RouteEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await this.find(tx, id);
      if (r.status === 'DONE' || r.status === 'CANCELLED') throw new BadRequestException('This route is closed');
      if (r.status !== 'DRAFT' && dto.date !== undefined && dto.date !== r.date.toISOString().slice(0, 10)) throw new BadRequestException('Unlock the route to change its date');
      await this.checkRefs(tx, dto);
      const updated = await tx.deliveryRoute.update({
        where: { id },
        data: { date: dto.date ? day(dto.date) : undefined, regionId: dto.regionId, district: dto.district === undefined ? undefined : dto.district?.trim() || null, vehicleId: dto.vehicleId, driverId: dto.driverId, note: dto.note === undefined ? undefined : dto.note?.trim() || null },
      });
      if (r.status !== 'DRAFT') await this.stamp(tx, id);
      return updated;
    });
  }

  /** Put dispatches on the route or take them off (only while it is a draft). */
  @Post('routes/:id/stops')
  @RequirePermissions('delivery.manage')
  stops(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StopsDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await this.find(tx, id);
      if (r.status !== 'DRAFT') throw new BadRequestException('The route is locked. Unlock it to change its stops.');
      for (const did of dto.add ?? []) {
        const d = await tx.dispatch.findUnique({ where: { id: did } });
        if (!d) throw new BadRequestException('A dispatch was not found');
        if (d.status !== 'PACKING' && d.status !== 'READY') throw new BadRequestException(`${d.number} has already left or is closed`);
        if (d.mode !== 'vehicle') throw new BadRequestException(`${d.number} goes by ${d.mode}, not on a vehicle`);
        if (d.routeId && d.routeId !== id) throw new BadRequestException(`${d.number} is on another route`);
      }
      if (dto.add?.length) await tx.dispatch.updateMany({ where: { id: { in: dto.add } }, data: { routeId: id, scheduledOn: r.date } });
      if (dto.remove?.length) await tx.dispatch.updateMany({ where: { id: { in: dto.remove }, routeId: id }, data: { routeId: null } });
      return { ok: true };
    });
  }

  /**
   * DRAFT → LOCKED (stops fixed, vehicle and driver written on each dispatch) → DISPATCHING (on the road)
   * → DONE (every stop delivered or cancelled). LOCKED can go back to DRAFT; anything open can be cancelled.
   */
  @Post('routes/:id/status')
  @RequirePermissions('delivery.manage')
  status(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RouteStatusDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const r = await tx.deliveryRoute.findUnique({ where: { id }, include: { dispatches: true, vehicle: true, driver: true } });
      if (!r) throw new NotFoundException('Route not found');
      const allowed: Record<RouteStatus, RouteStatus[]> = { DRAFT: ['LOCKED', 'CANCELLED'], LOCKED: ['DRAFT', 'DISPATCHING', 'CANCELLED'], DISPATCHING: ['DONE'], DONE: [], CANCELLED: [] };
      if (!allowed[r.status as RouteStatus].includes(dto.to)) throw new BadRequestException(`A ${r.status.toLowerCase()} route cannot become ${dto.to.toLowerCase()}`);
      if (dto.to === 'LOCKED') {
        if (!r.dispatches.length) throw new BadRequestException('Add at least one dispatch first');
        if (!r.vehicleId || !r.driverId) throw new BadRequestException('Pick the vehicle and the driver first');
      }
      if (dto.to === 'DISPATCHING') {
        const notOut = r.dispatches.filter((d) => d.status === 'PACKING' || d.status === 'READY');
        if (notOut.length) throw new BadRequestException(`Send these out from Dispatch first (they need their serial numbers checked): ${notOut.map((d) => d.number).join(', ')}`);
      }
      if (dto.to === 'DONE') {
        const open = r.dispatches.filter((d) => d.status !== 'DELIVERED' && d.status !== 'CANCELLED');
        if (open.length) throw new BadRequestException(`Record the drop for: ${open.map((d) => d.number).join(', ')}`);
      }
      if (dto.to === 'CANCELLED') {
        if (r.dispatches.some((d) => d.status === 'IN_TRANSIT' || d.status === 'DELIVERED')) throw new BadRequestException('Material on this route has already left');
        await tx.dispatch.updateMany({ where: { routeId: id }, data: { routeId: null } });
      }
      await tx.deliveryRoute.update({ where: { id }, data: { status: dto.to } });
      if (dto.to === 'LOCKED') await this.stamp(tx, id);
      if (dto.to === 'DISPATCHING') {
        for (const d of r.dispatches) await event(tx, auth.companyId, d.projectId, auth.id, `On route ${r.number} (${r.vehicle?.number}, ${r.driver?.name})`);
      }
      return { ok: true };
    });
  }

  // ── Stock away: shortages ──

  /** Lines that fell short at a drop, still to settle, and the last settled ones. */
  @Get('shortages')
  @RequirePermissions('inventory.view', 'dispatch.manage')
  shortages(@Auth() auth: AuthContext, @Query('settled') settled?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.dispatchLine.findMany({
        where: { shortQty: { gt: 0 }, shortOutcome: settled === '1' ? { not: null } : null },
        include: { item: { select: { name: true, unit: true, sku: true } }, dispatch: { select: { id: true, number: true, deliveredAt: true, dropResult: true, dropNote: true, route: { select: { number: true } }, project: { select: { id: true, code: true, name: true, city: true } } } } },
        orderBy: { dispatch: { deliveredAt: 'desc' } }, take: 200,
      });
      return plain(rows);
    });
  }

  // ── helpers ──

  private summary<T extends { dispatches: { status: string; lines: { qty: Prisma.Decimal }[] }[] }>(r: T) {
    const by = (s: string) => r.dispatches.filter((d) => d.status === s).length;
    return { ...r, stops: r.dispatches.length, delivered: by('DELIVERED'), onRoad: by('IN_TRANSIT'), packing: by('PACKING') + by('READY') };
  }

  /** Writes the route's vehicle, driver and date onto its dispatches (they print on the dispatch note). */
  private async stamp(tx: Tx, id: string) {
    const r = await tx.deliveryRoute.findUniqueOrThrow({ where: { id }, include: { vehicle: true, driver: true } });
    await tx.dispatch.updateMany({ where: { routeId: id, status: { in: ['PACKING', 'READY'] } }, data: { vehicle: r.vehicle?.number ?? null, driver: r.driver ? `${r.driver.name}${r.driver.phone ? ` (${r.driver.phone})` : ''}`.slice(0, 80) : null, scheduledOn: r.date } });
  }

  private async checkRefs(tx: Tx, dto: { regionId?: string | null; vehicleId?: string | null; driverId?: string | null }) {
    if (dto.regionId && !(await tx.region.findUnique({ where: { id: dto.regionId } }))) throw new BadRequestException('Unknown region');
    if (dto.vehicleId && !(await tx.vehicle.findFirst({ where: { id: dto.vehicleId, active: true } }))) throw new BadRequestException('Pick an active vehicle');
    if (dto.driverId && !(await tx.driver.findFirst({ where: { id: dto.driverId, active: true } }))) throw new BadRequestException('Pick an active driver');
  }

  private async find(tx: Tx, id: string) {
    const r = await tx.deliveryRoute.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Route not found');
    return r;
  }

  private regNo(s: string) {
    return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
}
