import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { DispatchStatus, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { ownsKey } from '../common/files.controller';
import { notify } from '../common/notify';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { event, isLocked, projectScope, syncTriggers } from '../ops/workflow';
import { moveSerials } from './serials';
import { applyMove, ensureInventoryDefaults, freeQty, q3, releaseProject, reserveForProject } from './stock';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (d: Prisma.Decimal | null | undefined) => (d ? d.toNumber() : 0);

class BoqLineDto {
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  @IsOptional() @nullable() @IsString() @MaxLength(200) note?: string | null;
}

class BoqDto {
  @IsUUID() warehouseId: string;
  @IsArray() @ArrayMaxSize(150) @ValidateNested({ each: true }) @Type(() => BoqLineDto) lines: BoqLineDto[];
}

class QtyLineDto {
  @IsUUID() materialId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) qty: number;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[]; // returns: which units came back
}

class LineSerialsDto {
  @IsUUID() lineId: string;
  @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials: string[];
}

class SiteDto {
  @IsArray() @ArrayMaxSize(150) @ValidateNested({ each: true }) @Type(() => QtyLineDto) lines: QtyLineDto[];
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

class DispatchDto {
  @IsUUID() projectId: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => QtyLineDto) lines?: QtyLineDto[]; // default: everything held and not yet packed
  @IsOptional() @IsIn(['vehicle', 'courier', 'pickup']) mode?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(40) vehicle?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) driver?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) courier?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) trackingNo?: string | null;
  @IsOptional() @nullable() @Matches(DATE) scheduledOn?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
}

class DispatchEditDto {
  @IsOptional() @IsIn(['vehicle', 'courier', 'pickup']) mode?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(40) vehicle?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) driver?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) courier?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(80) trackingNo?: string | null;
  @IsOptional() @nullable() @Matches(DATE) scheduledOn?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
}

class DispatchStatusDto {
  @IsIn(['READY', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED']) to: DispatchStatus;
  @IsOptional() @IsString() @MaxLength(80) receivedBy?: string;
  @IsOptional() @IsString() @MaxLength(200) proofKey?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LineSerialsDto) serials?: LineSerialsDto[]; // leaving: the units on each serial-tracked line
  // Delivering: how the drop went. partial = some lines short (give them); failed = nothing reached the site.
  @IsOptional() @IsIn(['delivered', 'partial', 'failed']) dropResult?: 'delivered' | 'partial' | 'failed';
  @IsOptional() @IsArray() @ArrayMaxSize(150) @ValidateNested({ each: true }) @Type(() => ShortLineDto) short?: ShortLineDto[];
}

class ShortLineDto {
  @IsUUID() lineId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) qty: number;
}

class ShortOutcomeDto {
  @IsIn(['resent', 'lost', 'returned']) outcome: 'resent' | 'lost' | 'returned';
  @IsString() @MaxLength(300) note: string;
}

class DispatchQuery {
  @IsOptional() @IsString() status?: string; // a DispatchStatus or 'open' / 'all'
  @IsOptional() @IsUUID() warehouseId?: string;
}

const OPEN: DispatchStatus[] = ['PACKING', 'READY'];

/** A project's material list (BOQ), dispatches to its site, what comes back, and what it all cost. */
@RequireModule('inventory')
@Controller('inv')
export class MaterialsController {
  constructor(private prisma: PrismaService) {}

  @Get('projects/:id/materials')
  materials(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await ensureInventoryDefaults(tx, auth.companyId);
      const p = await this.find(tx, auth, id);
      const [materials, dispatches, returns, warehouses, gate, serials] = await Promise.all([
        tx.projectMaterial.findMany({ where: { projectId: id }, orderBy: { sort: 'asc' }, include: { item: { select: { id: true, sku: true, name: true, brand: true, unit: true, avgCost: true, serialTracked: true } } } }),
        tx.dispatch.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, include: { lines: { include: { item: { select: { name: true, unit: true } } } }, createdBy: { select: { name: true } } } }),
        tx.stockReturn.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' }, include: { item: { select: { name: true, unit: true } } } }),
        tx.warehouse.findMany({ where: { active: true }, select: { id: true, name: true, isDefault: true } }),
        this.gate(tx, id),
        // Units of serial-tracked items sent to this site (and any that came back).
        tx.itemSerial.findMany({ where: { projectId: id }, orderBy: [{ itemId: 'asc' }, { serial: 'asc' }], select: { id: true, serial: true, status: true, itemId: true, dispatch: { select: { number: true } } } }),
      ]);
      const packing = await this.inOpenDispatches(tx, id);
      const rows = await Promise.all(materials.map(async (m) => ({
        ...m, free: p.warehouseId ? await freeQty(tx, p.warehouseId, m.itemId) : 0,
        short: q3(Math.max(0, num(m.qty) - num(m.dispatched) - num(m.reserved))),
        onSite: q3(num(m.dispatched) - num(m.returned)), packing: packing.get(m.id) ?? 0,
      })));
      // Before there is a list: what the accepted quote sold, for products linked to stock items.
      const suggest = !materials.length && p.quoteId
        ? (await tx.quoteItem.findMany({ where: { quoteId: p.quoteId, product: { itemId: { not: null } } }, select: { qty: true, product: { select: { item: { select: { id: true, sku: true, name: true, unit: true } } } } } }))
            .map((l) => ({ item: l.product!.item!, qty: num(l.qty) }))
        : [];
      const p2 = auth.permissions;
      const open = p.status === 'ACTIVE' || p.status === 'ON_HOLD';
      return plain({
        project: { id: p.id, code: p.code, name: p.name, status: p.status, warehouseId: p.warehouseId, boqStatus: p.boqStatus, boqConfirmedAt: p.boqConfirmedAt, capacityKw: p.capacityKw, systemType: p.systemType },
        materials: rows, dispatches, returns, warehouses, suggest, gate, serials,
        cost: rows.reduce((a, m) => a + num(m.qty) * num(m.item.avgCost), 0),
        can: {
          edit: p2.has('boq.manage') && open,
          dispatch: p2.has('dispatch.manage') && open && p.boqStatus === 'confirmed',
          site: (p2.has('boq.manage') || p2.has('dispatch.manage')) && p.status !== 'CANCELLED',
        },
      });
    });
  }

  /** Saves the list. A confirmed list can still change: held stock follows the new quantities. */
  @Put('projects/:id/materials')
  @RequirePermissions('boq.manage')
  save(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BoqDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.status !== 'ACTIVE' && p.status !== 'ON_HOLD') throw new BadRequestException('The project is closed');
      const w = await tx.warehouse.findUnique({ where: { id: dto.warehouseId } });
      if (!w || !w.active) throw new BadRequestException('Pick an open warehouse');
      if (new Set(dto.lines.map((l) => l.itemId)).size !== dto.lines.length) throw new BadRequestException('An item appears twice; put it on one line');
      if ((await tx.item.count({ where: { id: { in: dto.lines.map((l) => l.itemId) } } })) !== dto.lines.length) throw new BadRequestException('Unknown item on the list');
      const current = await tx.projectMaterial.findMany({ where: { projectId: id }, include: { item: { select: { name: true, unit: true } } } });
      const packing = await this.inOpenDispatches(tx, id);

      if (dto.warehouseId !== p.warehouseId && current.some((m) => num(m.dispatched) > 0 || packing.get(m.id)))
        throw new BadRequestException('Material has already been packed or sent from the current warehouse, so it cannot change');
      if (dto.warehouseId !== p.warehouseId) await releaseProject(tx, auth.companyId, id, auth.id, 'Warehouse changed');

      for (const m of current) {
        const next = dto.lines.find((l) => l.itemId === m.itemId);
        const floor = q3(num(m.dispatched) + (packing.get(m.id) ?? 0));
        if ((next?.qty ?? 0) < floor - 0.0005) throw new BadRequestException(`${m.item.name}: ${floor} ${m.item.unit} are already packed or sent, so the list cannot ask for less`);
        // Let go of anything held beyond the new need.
        const fresh = await tx.projectMaterial.findUniqueOrThrow({ where: { id: m.id } });
        const excess = q3(num(fresh.reserved) + num(fresh.dispatched) - (next?.qty ?? 0));
        if (excess > 0 && num(fresh.reserved) > 0 && p.warehouseId === dto.warehouseId) {
          const drop = Math.min(excess, num(fresh.reserved));
          await applyMove(tx, { companyId: auth.companyId, warehouseId: dto.warehouseId, itemId: m.itemId, type: 'UNRESERVE', qty: -drop, projectId: id, reference: p.code, note: 'Material list changed', userId: auth.id });
          await tx.projectMaterial.update({ where: { id: m.id }, data: { reserved: q3(num(fresh.reserved) - drop) } });
        }
        if (!next) {
          if (num(m.dispatched) > 0 || num(m.returned) > 0) throw new BadRequestException(`${m.item.name} has been sent to the site, so it stays on the list`);
          await tx.projectMaterial.delete({ where: { id: m.id } });
        }
      }
      for (const [i, l] of dto.lines.entries()) {
        await tx.projectMaterial.upsert({
          where: { projectId_itemId: { projectId: id, itemId: l.itemId } },
          create: { companyId: auth.companyId, projectId: id, itemId: l.itemId, qty: l.qty, note: l.note?.trim() || null, sort: i },
          update: { qty: l.qty, note: l.note?.trim() || null, sort: i },
        });
      }
      const boqStatus = p.boqStatus === 'confirmed' ? 'confirmed' : dto.lines.length ? 'draft' : 'none';
      await tx.project.update({ where: { id }, data: { warehouseId: dto.warehouseId, boqStatus } });
      if (boqStatus === 'confirmed') await reserveForProject(tx, auth.companyId, id, auth.id);
      await event(tx, auth.companyId, id, auth.id, `Material list saved (${dto.lines.length} item${dto.lines.length === 1 ? '' : 's'})`);
      await syncTriggers(tx, auth.companyId, id, auth.id);
      return { ok: true };
    });
  }

  /** Confirming the list holds free stock for it; what is missing shows up in demand planning. */
  @Post('projects/:id/materials/confirm')
  @RequirePermissions('boq.manage')
  confirm(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.status !== 'ACTIVE' && p.status !== 'ON_HOLD') throw new BadRequestException('The project is closed');
      if (p.boqStatus === 'confirmed') throw new BadRequestException('The list is already confirmed');
      if (!(await tx.projectMaterial.count({ where: { projectId: id } }))) throw new BadRequestException('Add the material first');
      await tx.project.update({ where: { id }, data: { boqStatus: 'confirmed', boqConfirmedAt: new Date() } });
      const r = await reserveForProject(tx, auth.companyId, id, auth.id);
      await event(tx, auth.companyId, id, auth.id, r.short > 0 ? 'Material list confirmed; some items are short and wait for purchase' : 'Material list confirmed; all stock held');
      await syncTriggers(tx, auth.companyId, id, auth.id);
      return r;
    });
  }

  @Post('projects/:id/materials/reopen')
  @RequirePermissions('boq.manage')
  reopen(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.boqStatus !== 'confirmed') throw new BadRequestException('The list is not confirmed');
      if ((await tx.projectMaterial.count({ where: { projectId: id, dispatched: { gt: 0 } } })) || (await tx.dispatch.count({ where: { projectId: id, status: { in: OPEN } } })))
        throw new BadRequestException('Material is already packed or sent; change the quantities instead of reopening');
      await releaseProject(tx, auth.companyId, id, auth.id, 'Material list reopened');
      await tx.project.update({ where: { id }, data: { boqStatus: 'draft', boqConfirmedAt: null } });
      // The step the confirmation ticked goes back to pending, unless later work already builds on it.
      const steps = await tx.projectStep.findMany({ where: { projectId: id } });
      const s = steps.find((x) => x.trigger === 'boq_confirmed' && x.status === 'DONE');
      if (s && !steps.some((x) => x.status !== 'PENDING' && x.dependsOn.includes(s.key))) {
        await tx.projectStep.update({ where: { id: s.id }, data: { status: 'PENDING', doneAt: null, doneById: null, note: null } });
      }
      await event(tx, auth.companyId, id, auth.id, 'Material list reopened; held stock released');
      return { ok: true };
    });
  }

  @Post('projects/:id/materials/reserve')
  @RequirePermissions('boq.manage', 'dispatch.manage')
  reserve(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (p.boqStatus !== 'confirmed') throw new BadRequestException('Confirm the material list first');
      return reserveForProject(tx, auth.companyId, id, auth.id);
    });
  }

  /** Material the job did not use, still sitting at the site. */
  @Post('projects/:id/materials/leftover')
  @RequirePermissions('boq.manage', 'dispatch.manage')
  leftover(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SiteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      const ms = await tx.projectMaterial.findMany({ where: { projectId: id }, include: { item: { select: { name: true, unit: true } } } });
      let n = 0;
      for (const l of dto.lines.filter((x) => x.qty >= 0)) {
        const m = ms.find((x) => x.id === l.materialId);
        if (!m) throw new BadRequestException('A line does not belong to this project');
        const onSite = q3(num(m.dispatched) - num(m.returned));
        if (l.qty > onSite + 0.0005) throw new BadRequestException(`${m.item.name}: only ${onSite} ${m.item.unit} went to the site`);
        if (l.qty !== num(m.leftOnSite)) { await tx.projectMaterial.update({ where: { id: m.id }, data: { leftOnSite: l.qty } }); n++; }
      }
      if (n) await event(tx, auth.companyId, id, auth.id, 'Material left on site updated');
      return { ok: true, project: p.code };
    });
  }

  /** Brings material back from the site; it waits in "returns to check" before it is usable again. */
  @Post('projects/:id/materials/return')
  @RequirePermissions('boq.manage', 'dispatch.manage')
  returnFromSite(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SiteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, id);
      if (!p.warehouseId) throw new BadRequestException('The project has no warehouse');
      const ms = await tx.projectMaterial.findMany({ where: { projectId: id }, include: { item: { select: { id: true, name: true, unit: true, serialTracked: true } } } });
      const lines = dto.lines.filter((l) => l.qty > 0);
      if (!lines.length) throw new BadRequestException('Enter what is coming back');
      for (const l of lines) {
        const m = ms.find((x) => x.id === l.materialId);
        if (!m) throw new BadRequestException('A line does not belong to this project');
        const onSite = q3(num(m.dispatched) - num(m.returned));
        if (l.qty > onSite + 0.0005) throw new BadRequestException(`${m.item.name}: only ${onSite} ${m.item.unit} is at the site`);
        await tx.projectMaterial.update({ where: { id: m.id }, data: { returned: q3(num(m.returned) + l.qty), leftOnSite: q3(Math.max(0, num(m.leftOnSite) - l.qty)) } });
        await moveSerials(tx, auth.companyId, m.item, l.qty, l.serials, { exact: false, from: ['DISPATCHED'], where: { projectId: id }, to: { status: 'RETURNED', warehouseId: p.warehouseId }, place: 'on this project' });
        await tx.stockReturn.create({ data: { companyId: auth.companyId, warehouseId: p.warehouseId, itemId: m.itemId, projectId: id, qty: l.qty, source: 'site', reason: dto.reason?.trim() || null, createdById: auth.id } });
      }
      await event(tx, auth.companyId, id, auth.id, `Material sent back to the warehouse (${lines.length} item${lines.length === 1 ? '' : 's'})`);
      return { ok: true };
    });
  }

  // ── Dispatch ──

  @Get('dispatches')
  @RequirePermissions('inventory.view', 'dispatch.manage')
  dispatches(@Auth() auth: AuthContext, @Query() f: DispatchQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const wh = f.warehouseId ? { warehouseId: f.warehouseId } : {};
      const status = f.status === 'open' ? { status: { in: OPEN } } : f.status && f.status !== 'all' ? { status: f.status as DispatchStatus } : {};
      const [items, counts, confirmed] = await Promise.all([
        tx.dispatch.findMany({
          where: { ...wh, ...status }, orderBy: [{ scheduledOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: 300,
          include: { project: { select: { id: true, code: true, name: true, city: true, address: true, phone: true } }, warehouse: { select: { name: true } }, lines: { include: { item: { select: { name: true, unit: true, serialTracked: true } } } }, createdBy: { select: { name: true } } },
        }),
        tx.dispatch.groupBy({ by: ['status'], where: wh, _count: true }),
        tx.project.findMany({
          where: { boqStatus: 'confirmed', status: { in: ['ACTIVE', 'ON_HOLD'] }, ...wh },
          select: { id: true, code: true, name: true, city: true, status: true, boqConfirmedAt: true, materials: { select: { id: true, qty: true, reserved: true, dispatched: true, item: { select: { name: true, unit: true } } } } },
          orderBy: { boqConfirmedAt: 'asc' },
        }),
      ]);
      // Projects with held stock not yet on a dispatch note, and projects still waiting for material.
      const toPack: unknown[] = [], waiting: unknown[] = [];
      for (const p of confirmed) {
        const packing = await this.inOpenDispatches(tx, p.id);
        const ready = p.materials.reduce((a, m) => a + Math.max(0, num(m.reserved) - (packing.get(m.id) ?? 0)), 0);
        const short = p.materials.filter((m) => num(m.qty) - num(m.dispatched) - num(m.reserved) > 0.0005).map((m) => `${m.item.name} (${q3(num(m.qty) - num(m.dispatched) - num(m.reserved))} ${m.item.unit})`);
        const gate = await this.gate(tx, p.id);
        if (ready > 0) toPack.push({ id: p.id, code: p.code, name: p.name, city: p.city, status: p.status, units: q3(ready), short, gate });
        else if (short.length) waiting.push({ id: p.id, code: p.code, name: p.name, city: p.city, short });
      }
      return plain({ items, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])), toPack, waiting });
    });
  }

  @Post('dispatches')
  @RequirePermissions('dispatch.manage')
  createDispatch(@Auth() auth: AuthContext, @Body() dto: DispatchDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await this.find(tx, auth, dto.projectId);
      if (p.boqStatus !== 'confirmed') throw new BadRequestException('Confirm the material list first');
      if (p.status !== 'ACTIVE' && p.status !== 'ON_HOLD') throw new BadRequestException('The project is closed');
      const ms = await tx.projectMaterial.findMany({ where: { projectId: p.id }, include: { item: { select: { name: true, unit: true } } } });
      const packing = await this.inOpenDispatches(tx, p.id);
      const avail = (m: (typeof ms)[number]) => q3(num(m.reserved) - (packing.get(m.id) ?? 0));
      const lines = dto.lines?.length ? dto.lines.filter((l) => l.qty > 0) : ms.filter((m) => avail(m) > 0).map((m) => ({ materialId: m.id, qty: avail(m) }));
      if (!lines.length) throw new BadRequestException('Nothing is held for this project to pack. Reserve stock first.');
      for (const l of lines) {
        const m = ms.find((x) => x.id === l.materialId);
        if (!m) throw new BadRequestException('A line does not belong to this project');
        if (l.qty > avail(m) + 0.0005) throw new BadRequestException(`${m.item.name}: only ${avail(m)} ${m.item.unit} is held and not yet packed`);
      }
      const d = await tx.dispatch.create({
        data: {
          companyId: auth.companyId, number: await nextCode(tx, auth.companyId, 'dispatch', auth.timezone), projectId: p.id, warehouseId: p.warehouseId!, createdById: auth.id,
          ...this.shipping(dto),
          lines: { create: lines.map((l) => ({ companyId: auth.companyId, materialId: l.materialId, itemId: ms.find((m) => m.id === l.materialId)!.itemId, qty: l.qty })) },
        },
      });
      await event(tx, auth.companyId, p.id, auth.id, `Dispatch ${d.number} being packed`);
      return { id: d.id, number: d.number };
    });
  }

  @Patch('dispatches/:id')
  @RequirePermissions('dispatch.manage')
  editDispatch(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DispatchEditDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const d = await tx.dispatch.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('Dispatch not found');
      if (d.status === 'DELIVERED' || d.status === 'CANCELLED') throw new BadRequestException('This dispatch is closed');
      const old = d.scheduledOn?.toISOString().slice(0, 10) ?? null;
      await tx.dispatch.update({ where: { id }, data: this.shipping({ ...dto, mode: dto.mode ?? d.mode }) });
      if (dto.scheduledOn !== undefined && dto.scheduledOn !== old && old) await event(tx, auth.companyId, d.projectId, auth.id, `Dispatch ${d.number} rescheduled to ${dto.scheduledOn ?? 'no date'}`);
      return { ok: true };
    });
  }

  @Post('dispatches/:id/status')
  @RequirePermissions('dispatch.manage')
  move(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DispatchStatusDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const d = await tx.dispatch.findUnique({ where: { id }, include: { lines: { include: { material: true, item: { select: { id: true, name: true, avgCost: true, serialTracked: true } } } }, project: true } });
      if (!d) throw new NotFoundException('Dispatch not found');
      const allowed: Record<DispatchStatus, DispatchStatus[]> = { PACKING: ['READY', 'IN_TRANSIT', 'CANCELLED'], READY: ['IN_TRANSIT', 'CANCELLED', 'PACKING'], IN_TRANSIT: ['DELIVERED'], DELIVERED: [], CANCELLED: [] };
      if (!allowed[d.status].includes(dto.to)) throw new BadRequestException(`A ${d.status.toLowerCase().replace('_', ' ')} dispatch cannot become ${dto.to.toLowerCase().replace('_', ' ')}`);

      if (dto.to === 'IN_TRANSIT') {
        if (d.project.status !== 'ACTIVE') throw new BadRequestException(d.project.status === 'ON_HOLD' ? 'The project is on hold' : 'The project is closed');
        const gate = await this.gate(tx, d.projectId);
        if (gate) throw new BadRequestException(`Not cleared to leave yet. Waiting on: ${gate.join(', ')}`);
        const at = new Date();
        for (const l of d.lines) {
          const given = dto.serials?.find((x) => x.lineId === l.id)?.serials;
          await moveSerials(tx, auth.companyId, l.item, num(l.qty), given, {
            exact: true, from: ['IN_STOCK', 'RETURNED'], where: { warehouseId: d.warehouseId }, createMissing: true, place: 'at this warehouse',
            to: { status: 'DISPATCHED', projectId: d.projectId, dispatchId: id, dispatchedAt: at, warehouseId: null },
          });
          await applyMove(tx, { companyId: auth.companyId, warehouseId: d.warehouseId, itemId: l.itemId, type: 'DISPATCH', qty: -num(l.qty), fromReserved: true, unitCost: num(l.item.avgCost), projectId: d.projectId, dispatchId: id, reference: d.number, userId: auth.id });
          const m = await tx.projectMaterial.findUniqueOrThrow({ where: { id: l.materialId } });
          await tx.projectMaterial.update({ where: { id: m.id }, data: { reserved: q3(num(m.reserved) - num(l.qty)), dispatched: q3(num(m.dispatched) + num(l.qty)) } });
        }
        await tx.dispatch.update({ where: { id }, data: { status: 'IN_TRANSIT', dispatchedAt: new Date(), note: dto.note?.trim() || d.note } });
        await event(tx, auth.companyId, d.projectId, auth.id, `Dispatch ${d.number} left the warehouse`);
        await notify(tx, auth.companyId, auth.id, [d.project.managerId], { kind: 'dispatch', title: `Material on the way: ${d.project.code}`, body: `${d.number} · ${d.project.name}`, link: `/ops/projects/${d.projectId}?tab=materials` });
      } else if (dto.to === 'DELIVERED') {
        if (dto.proofKey && !ownsKey(auth.companyId, dto.proofKey)) throw new BadRequestException('Unknown proof file');
        const result = dto.dropResult ?? 'delivered';
        // What did not reach the site waits in "Stock away → shortages" until someone says what became of it.
        const shorts = result === 'failed' ? d.lines.map((l) => ({ lineId: l.id, qty: num(l.qty) })) : result === 'partial' ? (dto.short ?? []).filter((x) => x.qty > 0) : [];
        if (result === 'partial' && !shorts.length) throw new BadRequestException('Say which items fell short');
        if (result !== 'delivered' && !dto.note?.trim()) throw new BadRequestException('Say what went wrong at the drop');
        for (const sh of shorts) {
          const l = d.lines.find((x) => x.id === sh.lineId);
          if (!l) throw new BadRequestException('A short line is not on this dispatch');
          if (sh.qty > num(l.qty) + 0.0005) throw new BadRequestException(`${l.item.name}: only ${num(l.qty)} went on this dispatch`);
          await tx.dispatchLine.update({ where: { id: l.id }, data: { shortQty: sh.qty, shortOutcome: null } });
        }
        await tx.dispatch.update({ where: { id }, data: { status: 'DELIVERED', deliveredAt: new Date(), receivedBy: dto.receivedBy?.trim() || null, proofKey: dto.proofKey ?? null, note: dto.note?.trim() || d.note, dropResult: result, dropNote: result === 'delivered' ? null : dto.note!.trim() } });
        await event(tx, auth.companyId, d.projectId, auth.id, result === 'failed' ? `Dispatch ${d.number} could not be delivered: ${dto.note!.trim()}`
          : `Dispatch ${d.number} delivered${result === 'partial' ? ` short (${shorts.length} item${shorts.length === 1 ? '' : 's'})` : ''}${dto.receivedBy?.trim() ? `, received by ${dto.receivedBy.trim()}` : ''}`);
        if (shorts.length) await notify(tx, auth.companyId, auth.id, [d.project.managerId], { kind: 'dispatch', title: `Delivery short: ${d.project.code}`, body: `${d.number} · ${dto.note!.trim()}`, link: `/ops/projects/${d.projectId}?tab=materials` });
      } else {
        await tx.dispatch.update({ where: { id }, data: { status: dto.to, note: dto.note?.trim() || d.note } });
        if (dto.to === 'CANCELLED') await event(tx, auth.companyId, d.projectId, auth.id, `Dispatch ${d.number} cancelled; the material stays held`);
      }
      await syncTriggers(tx, auth.companyId, d.projectId, auth.id);
      return { ok: true };
    });
  }

  /** What became of material that fell short at a drop: sent again, lost on the way, or brought back. */
  @Post('dispatch-lines/:lineId/short')
  @RequirePermissions('dispatch.manage')
  resolveShort(@Auth() auth: AuthContext, @Param('lineId', ParseUUIDPipe) lineId: string, @Body() dto: ShortOutcomeDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const l = await tx.dispatchLine.findUnique({ where: { id: lineId }, include: { dispatch: { include: { project: true } }, material: true, item: { select: { id: true, name: true, unit: true, serialTracked: true } } } });
      if (!l || !l.shortQty || num(l.shortQty) <= 0) throw new NotFoundException('No shortage on this line');
      if (l.shortOutcome) throw new BadRequestException('This shortage is already settled');
      if (dto.note.trim().length < 3) throw new BadRequestException('Add a short note');
      const qty = num(l.shortQty), d = l.dispatch, m = l.material;
      if (dto.outcome === 'returned') {
        // Back in the warehouse it left from, waiting in "returns to check".
        await tx.projectMaterial.update({ where: { id: m.id }, data: { returned: q3(num(m.returned) + qty) } });
        await moveSerials(tx, auth.companyId, l.item, qty, undefined, { exact: false, from: ['DISPATCHED'], where: { dispatchId: d.id }, to: { status: 'RETURNED', warehouseId: d.warehouseId }, place: 'on this dispatch' });
        await tx.stockReturn.create({ data: { companyId: auth.companyId, warehouseId: d.warehouseId, itemId: l.itemId, projectId: d.projectId, qty, source: 'site', reason: `Short at drop (${d.number}): ${dto.note.trim()}`, createdById: auth.id } });
      } else if (dto.outcome === 'lost') {
        // Gone: the project still needs it, so it counts as not sent.
        await tx.projectMaterial.update({ where: { id: m.id }, data: { dispatched: q3(Math.max(0, num(m.dispatched) - qty)) } });
        await moveSerials(tx, auth.companyId, l.item, qty, undefined, { exact: false, from: ['DISPATCHED'], where: { dispatchId: d.id }, to: { status: 'WRITTEN_OFF' }, place: 'on this dispatch' });
      }
      await tx.dispatchLine.update({ where: { id: lineId }, data: { shortOutcome: dto.outcome, shortNote: dto.note.trim() } });
      const word = { resent: 'sent again', lost: 'lost in transit', returned: 'brought back to the warehouse' }[dto.outcome];
      await event(tx, auth.companyId, d.projectId, auth.id, `${q3(qty)} ${l.item.unit} ${l.item.name} short on ${d.number}: ${word} · ${dto.note.trim()}`);
      return { ok: true };
    });
  }

  // ── Project cost ──

  @Get('cost')
  @RequirePermissions('inventory.view')
  costs(@Auth() auth: AuthContext, @Query('status') status?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const projects = await tx.project.findMany({
        where: status === 'all' ? {} : status === 'completed' ? { status: 'COMPLETED' } : { status: { in: ['ACTIVE', 'ON_HOLD'] } },
        select: { id: true, code: true, name: true, city: true, status: true, value: true }, orderBy: { createdAt: 'desc' }, take: 500,
      });
      const ids = projects.map((p) => p.id);
      const [moves, claims, planned] = await Promise.all([
        tx.stockMove.findMany({ where: { projectId: { in: ids }, type: { in: ['DISPATCH', 'RETURN'] } }, select: { projectId: true, qty: true, unitCost: true } }),
        tx.claim.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, kind: { in: ['EXPENSE', 'SUBCONTRACT'] }, status: { in: ['APPROVED', 'PAID'] } }, _sum: { amount: true } }),
        tx.projectMaterial.findMany({ where: { projectId: { in: ids } }, select: { projectId: true, qty: true, item: { select: { avgCost: true } } } }),
      ]);
      return plain(projects.map((p) => {
        const material = moves.filter((m) => m.projectId === p.id).reduce((a, m) => a - num(m.qty) * num(m.unitCost), 0);
        const other = num(claims.find((c) => c.projectId === p.id)?._sum.amount);
        const budget = planned.filter((m) => m.projectId === p.id).reduce((a, m) => a + num(m.qty) * num(m.item.avgCost), 0);
        return { ...p, material: Math.round(material * 100) / 100, other, budget: Math.round(budget * 100) / 100, total: Math.round((material + other) * 100) / 100 };
      }));
    });
  }

  @Get('cost/:id')
  @RequirePermissions('inventory.view')
  cost(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.project.findUnique({ where: { id }, select: { id: true, code: true, name: true, status: true, value: true, capacityKw: true } });
      if (!p) throw new NotFoundException('Project not found');
      const [moves, claims, materials] = await Promise.all([
        tx.stockMove.findMany({ where: { projectId: id, type: { in: ['DISPATCH', 'RETURN'] } }, include: { item: { select: { id: true, sku: true, name: true, unit: true } } } }),
        tx.claim.findMany({ where: { projectId: id, kind: { in: ['EXPENSE', 'SUBCONTRACT'] }, status: { in: ['APPROVED', 'PAID'] } }, select: { id: true, kind: true, category: true, amount: true, payee: true, spentOn: true, user: { select: { name: true } } }, orderBy: { spentOn: 'asc' } }),
        tx.projectMaterial.findMany({ where: { projectId: id }, include: { item: { select: { id: true, sku: true, name: true, unit: true, avgCost: true } } } }),
      ]);
      const byItem = new Map<string, { item: { id: string; sku: string; name: string; unit: string }; sent: number; back: number; cost: number }>();
      for (const m of moves) {
        const e = byItem.get(m.itemId) ?? { item: m.item, sent: 0, back: 0, cost: 0 };
        if (m.type === 'DISPATCH') e.sent -= num(m.qty); else e.back += num(m.qty);
        e.cost -= num(m.qty) * num(m.unitCost);
        byItem.set(m.itemId, e);
      }
      const lines = [...byItem.values()].map((e) => ({ ...e, sent: q3(e.sent), back: q3(e.back), used: q3(e.sent - e.back), cost: Math.round(e.cost * 100) / 100 }));
      const material = lines.reduce((a, l) => a + l.cost, 0);
      const other = claims.reduce((a, c) => a + num(c.amount), 0);
      const budget = materials.reduce((a, m) => a + num(m.qty) * num(m.item.avgCost), 0);
      return plain({ project: p, lines, claims, material, other, budget, total: material + other, margin: num(p.value) - material - other });
    });
  }

  /** Material can leave only once the step that ticks on dispatch is open (e.g. its payment is in). Returns what it still waits on. */
  private async gate(tx: Tx, projectId: string) {
    const steps = await tx.projectStep.findMany({ where: { projectId }, select: { key: true, name: true, status: true, dependsOn: true, trigger: true } });
    const s = steps.find((x) => x.trigger === 'dispatched' || x.trigger === 'delivered');
    if (!s || s.status !== 'PENDING' || !isLocked(s, steps)) return null;
    return s.dependsOn.map((k) => steps.find((x) => x.key === k)).filter((x) => x?.status === 'PENDING').map((x) => x!.name);
  }

  /** Units already on open (packing / ready) dispatch notes, per material line. */
  private async inOpenDispatches(tx: Tx, projectId: string) {
    const lines = await tx.dispatchLine.findMany({ where: { dispatch: { projectId, status: { in: OPEN } } }, select: { materialId: true, qty: true } });
    const m = new Map<string, number>();
    for (const l of lines) m.set(l.materialId, q3((m.get(l.materialId) ?? 0) + num(l.qty)));
    return m;
  }

  private shipping(dto: DispatchEditDto) {
    return {
      mode: dto.mode ?? 'vehicle', vehicle: dto.vehicle?.trim() || null, driver: dto.driver?.trim() || null, courier: dto.courier?.trim() || null,
      trackingNo: dto.trackingNo?.trim() || null, scheduledOn: dto.scheduledOn ? new Date(dto.scheduledOn + 'T00:00:00Z') : null, note: dto.note?.trim() || null,
    };
  }

  private async find(tx: Tx, auth: AuthContext, id: string) {
    const scope = auth.permissions.has('inventory.view') || auth.permissions.has('dispatch.manage') || auth.permissions.has('boq.manage') ? {} : projectScope(auth);
    const p = await tx.project.findFirst({ where: { AND: [scope, { id }] } });
    if (!p) throw new NotFoundException('Project not found');
    return p;
  }
}
