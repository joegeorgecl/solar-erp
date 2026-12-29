import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { PoStatus, Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain, round2 } from '../common/decimal';
import { notify, usersWithPermission } from '../common/notify';
import { nextCode } from '../common/numbering';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { today } from '../ops/workflow';
import { serialsIn } from './serials';
import { allocateArrivals, applyMove, averageIn, q3 } from './stock';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (d: Prisma.Decimal | null | undefined) => (d ? d.toNumber() : 0);

class LineDto {
  @IsUUID() itemId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) rate: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate: number;
}

class PoDto {
  @IsUUID() vendorId: string;
  @IsUUID() warehouseId: string;
  @IsOptional() @nullable() @Matches(DATE) expectedOn?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(1000) notes?: string | null;
  @IsArray() @ArrayMinSize(1, { message: 'Add at least one item' }) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[];
  @IsOptional() @IsBoolean() submit?: boolean; // place it now (or send for approval) instead of keeping a draft
}

class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class ReceiveLineDto {
  @IsUUID() lineId: string;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) qty: number;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsString({ each: true }) serials?: string[]; // one per unit, for serial-tracked items
}

class ReceiveDto {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReceiveLineDto) lines: ReceiveLineDto[];
  @IsOptional() @IsString() @MaxLength(80) reference?: string; // supplier invoice / delivery challan
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class CloseDto {
  @IsIn(['cancel', 'close']) action: 'cancel' | 'close'; // cancel: nothing received yet; close: stop waiting for the rest
  @IsString() @MaxLength(500) reason: string;
}

class PoQuery {
  @IsOptional() @IsString() status?: string; // a PoStatus, 'open', 'overdue' or 'all'
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @IsString() q?: string;
}

const STATUS_LABEL: Record<PoStatus, string> = { DRAFT: 'draft', PENDING_APPROVAL: 'waiting for approval', ORDERED: 'ordered', PARTIAL: 'partly received', RECEIVED: 'received', REJECTED: 'rejected', CANCELLED: 'cancelled' };

/** Purchase orders: draft → (approval above the limit) → ordered → received, partly or fully. */
@RequireModule('inventory')
@Controller('inv/pos')
export class PoController {
  constructor(private prisma: PrismaService) {}

  @Get()
  @RequirePermissions('inventory.view', 'po.create', 'po.approve', 'po.receive')
  list(@Auth() auth: AuthContext, @Query() f: PoQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t0 = today(auth.timezone);
      const open: PoStatus[] = ['PENDING_APPROVAL', 'ORDERED', 'PARTIAL'];
      const where: Prisma.PurchaseOrderWhereInput = {
        ...(f.status === 'open' ? { status: { in: open } }
          : f.status === 'overdue' ? { status: { in: ['ORDERED', 'PARTIAL'] }, expectedOn: { lt: t0 } }
          : f.status && f.status !== 'all' ? { status: f.status as PoStatus } : {}),
        ...(f.vendorId && { vendorId: f.vendorId }),
        ...(f.q?.trim() && { OR: [{ number: { contains: f.q.trim(), mode: 'insensitive' } }, { vendor: { name: { contains: f.q.trim(), mode: 'insensitive' } } }] }),
      };
      const [items, counts, overdue] = await Promise.all([
        tx.purchaseOrder.findMany({
          where, orderBy: { createdAt: 'desc' }, take: 300,
          include: { vendor: { select: { id: true, name: true } }, warehouse: { select: { name: true } }, createdBy: { select: { name: true } }, lines: { select: { qty: true, received: true } } },
        }),
        tx.purchaseOrder.groupBy({ by: ['status'], _count: true }),
        tx.purchaseOrder.count({ where: { status: { in: ['ORDERED', 'PARTIAL'] }, expectedOn: { lt: t0 } } }),
      ]);
      return plain({
        items: items.map(({ lines, ...po }) => ({
          ...po, overdue: (po.status === 'ORDERED' || po.status === 'PARTIAL') && !!po.expectedOn && po.expectedOn < t0,
          ordered: q3(lines.reduce((a, l) => a + num(l.qty), 0)), received: q3(lines.reduce((a, l) => a + num(l.received), 0)),
        })),
        counts: { ...Object.fromEntries(counts.map((c) => [c.status, c._count])), overdue },
        can: { create: auth.permissions.has('po.create'), approve: auth.permissions.has('po.approve'), receive: auth.permissions.has('po.receive') },
      });
    });
  }

  @Get(':id')
  @RequirePermissions('inventory.view', 'po.create', 'po.approve', 'po.receive')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const po = await tx.purchaseOrder.findUnique({
        where: { id },
        include: {
          vendor: true, warehouse: { select: { id: true, name: true } }, createdBy: { select: { id: true, name: true } }, decidedBy: { select: { name: true } },
          lines: { orderBy: { sort: 'asc' }, include: { item: { select: { id: true, sku: true, name: true, unit: true, serialTracked: true } } } },
        },
      });
      if (!po) throw new NotFoundException('Purchase order not found');
      const receipts = await tx.stockMove.findMany({ where: { poId: id, type: 'RECEIPT' }, orderBy: { createdAt: 'desc' }, include: { item: { select: { name: true, unit: true } }, user: { select: { name: true } } } });
      const company = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { poApprovalAbove: true } });
      const p = auth.permissions;
      return plain({
        ...po, receipts, approvalAbove: company.poApprovalAbove,
        can: {
          edit: p.has('po.create') && (po.status === 'DRAFT' || po.status === 'REJECTED'),
          decide: p.has('po.approve') && po.status === 'PENDING_APPROVAL' && po.createdById !== auth.id,
          receive: p.has('po.receive') && (po.status === 'ORDERED' || po.status === 'PARTIAL'),
          cancel: p.has('po.create') && ['DRAFT', 'PENDING_APPROVAL', 'ORDERED', 'REJECTED'].includes(po.status),
          close: (p.has('po.create') || p.has('po.receive')) && po.status === 'PARTIAL',
        },
      });
    });
  }

  @Post()
  @RequirePermissions('po.create')
  create(@Auth() auth: AuthContext, @Body() dto: PoDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.checkRefs(tx, dto);
      const po = await tx.purchaseOrder.create({
        data: { companyId: auth.companyId, number: await nextCode(tx, auth.companyId, 'po', auth.timezone), vendorId: dto.vendorId, warehouseId: dto.warehouseId, createdById: auth.id, ...this.header(dto), lines: { create: this.lines(dto, auth.companyId) } },
      });
      if (dto.submit) await this.submit(tx, auth, po.id);
      return { id: po.id, number: po.number };
    });
  }

  @Patch(':id')
  @RequirePermissions('po.create')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PoDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id } });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (po.status !== 'DRAFT' && po.status !== 'REJECTED') throw new BadRequestException('Only a draft or rejected order can be changed');
      await this.checkRefs(tx, dto);
      await tx.poLine.deleteMany({ where: { poId: id } });
      await tx.purchaseOrder.update({ where: { id }, data: { vendorId: dto.vendorId, warehouseId: dto.warehouseId, status: 'DRAFT', decidedById: null, decidedAt: null, decisionNote: null, ...this.header(dto), lines: { create: this.lines(dto, auth.companyId) } } });
      if (dto.submit) await this.submit(tx, auth, id);
      return { id, number: po.number };
    });
  }

  @Post(':id/submit')
  @RequirePermissions('po.create')
  submitPo(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => ({ status: await this.submit(tx, auth, id) }));
  }

  @Post(':id/decide')
  @RequirePermissions('po.approve')
  decide(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id } });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (po.status !== 'PENDING_APPROVAL') throw new BadRequestException('This order is not waiting for approval');
      if (po.createdById === auth.id) throw new ForbiddenException('Someone else must approve an order you raised');
      if (!dto.approve && !dto.note?.trim()) throw new BadRequestException('Say why the order is rejected');
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: dto.approve ? 'ORDERED' : 'REJECTED', decidedById: auth.id, decidedAt: new Date(), decisionNote: dto.note?.trim() || null, ...(dto.approve && { orderedOn: today(auth.timezone) }) },
      });
      await notify(tx, auth.companyId, auth.id, [po.createdById], { kind: 'po_decided', title: `${po.number} ${dto.approve ? 'approved' : 'rejected'}`, body: dto.note?.trim() || (dto.approve ? 'Place it with the vendor.' : null), link: `/inv/pos/${id}` });
      return { ok: true };
    });
  }

  /** Goods in. Each line can come in parts; stock and average cost move, and waiting projects get their share. */
  @Post(':id/receive')
  @RequirePermissions('po.receive')
  receive(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReceiveDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: { include: { item: true } } } });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (po.status !== 'ORDERED' && po.status !== 'PARTIAL') throw new BadRequestException(`Goods can't be received on an order that is ${STATUS_LABEL[po.status]}`);
      const got = dto.lines.filter((l) => l.qty > 0);
      if (!got.length) throw new BadRequestException('Enter what arrived');
      for (const r of got) {
        const line = po.lines.find((l) => l.id === r.lineId);
        if (!line) throw new BadRequestException('A line does not belong to this order');
        const left = q3(num(line.qty) - num(line.received));
        if (r.qty > left + 0.0005) throw new BadRequestException(`${line.item.name}: only ${left} ${line.item.unit} still to come`);
        await serialsIn(tx, auth.companyId, line.item, r.qty, r.serials, { warehouseId: po.warehouseId, poId: id, required: true });
        await averageIn(tx, line.itemId, r.qty, num(line.rate));
        await applyMove(tx, { companyId: auth.companyId, warehouseId: po.warehouseId, itemId: line.itemId, type: 'RECEIPT', qty: r.qty, unitCost: num(line.rate), poId: id, reference: dto.reference?.trim() ? `${po.number} · ${dto.reference.trim()}` : po.number, note: dto.note?.trim() || null, userId: auth.id });
        await tx.poLine.update({ where: { id: line.id }, data: { received: q3(num(line.received) + r.qty) } });
      }
      const after = await tx.poLine.findMany({ where: { poId: id } });
      const full = after.every((l) => num(l.received) >= num(l.qty) - 0.0005);
      await tx.purchaseOrder.update({ where: { id }, data: { status: full ? 'RECEIVED' : 'PARTIAL' } });
      await allocateArrivals(tx, auth.companyId, po.warehouseId, got.map((g) => po.lines.find((l) => l.id === g.lineId)!.itemId), auth.id);
      if (po.createdById) await notify(tx, auth.companyId, auth.id, [po.createdById], { kind: 'po_received', title: `${po.number} ${full ? 'received in full' : 'partly received'}`, body: null, link: `/inv/pos/${id}` });
      return { status: full ? 'RECEIVED' : 'PARTIAL' };
    });
  }

  @Post(':id/close')
  @RequirePermissions('po.create', 'po.receive')
  close(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id } });
      if (!po) throw new NotFoundException('Purchase order not found');
      if (dto.reason.trim().length < 3) throw new BadRequestException('Give a reason');
      if (dto.action === 'cancel') {
        if (!auth.permissions.has('po.create')) throw new ForbiddenException('Only purchase can cancel an order');
        if (!['DRAFT', 'PENDING_APPROVAL', 'ORDERED', 'REJECTED'].includes(po.status)) throw new BadRequestException('An order with goods received can only be closed, not cancelled');
        await tx.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED', decisionNote: dto.reason.trim() } });
      } else {
        if (po.status !== 'PARTIAL') throw new BadRequestException('Only a partly received order can be closed short');
        await tx.purchaseOrder.update({ where: { id }, data: { status: 'RECEIVED', decisionNote: `Closed short: ${dto.reason.trim()}` } });
      }
      return { ok: true };
    });
  }

  /** Places the order, or sends it for approval when its total is above the company's limit. */
  private async submit(tx: Tx, auth: AuthContext, id: string): Promise<PoStatus> {
    const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { vendor: { select: { name: true } } } });
    if (po.status !== 'DRAFT') throw new BadRequestException('Only a draft can be placed');
    const company = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { poApprovalAbove: true } });
    const needsApproval = company.poApprovalAbove != null && num(po.total) > num(company.poApprovalAbove);
    // An approver's own order still needs a second person above the limit.
    if (needsApproval) {
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'PENDING_APPROVAL' } });
      const approvers = (await usersWithPermission(tx, 'po.approve')).filter((u) => u !== auth.id);
      await notify(tx, auth.companyId, auth.id, approvers, { kind: 'po_approval', title: `Approve ${po.number}: ₹${num(po.total).toLocaleString('en-IN')}`, body: po.vendor.name, link: `/inv/pos/${id}` });
      return 'PENDING_APPROVAL';
    }
    await tx.purchaseOrder.update({ where: { id }, data: { status: 'ORDERED', orderedOn: today(auth.timezone) } });
    return 'ORDERED';
  }

  private header(dto: PoDto) {
    const subtotal = round2(dto.lines.reduce((a, l) => a + l.qty * l.rate, 0));
    const tax = round2(dto.lines.reduce((a, l) => a + (l.qty * l.rate * l.taxRate) / 100, 0));
    return { expectedOn: dto.expectedOn ? new Date(dto.expectedOn + 'T00:00:00Z') : null, notes: dto.notes?.trim() || null, subtotal, tax, total: round2(subtotal + tax) };
  }

  private lines(dto: PoDto, companyId: string) {
    return dto.lines.map((l, i) => ({ companyId, itemId: l.itemId, qty: l.qty, rate: l.rate, taxRate: l.taxRate, sort: i }));
  }

  private async checkRefs(tx: Tx, dto: PoDto) {
    const [v, w, items] = await Promise.all([
      tx.vendor.findUnique({ where: { id: dto.vendorId } }),
      tx.warehouse.findUnique({ where: { id: dto.warehouseId } }),
      tx.item.count({ where: { id: { in: [...new Set(dto.lines.map((l) => l.itemId))] } } }),
    ]);
    if (!v || !v.active) throw new BadRequestException('Pick an active vendor');
    if (!w || !w.active) throw new BadRequestException('Pick an open warehouse');
    if (items !== new Set(dto.lines.map((l) => l.itemId)).size) throw new BadRequestException('Unknown item on the order');
    if (new Set(dto.lines.map((l) => l.itemId)).size !== dto.lines.length) throw new BadRequestException('An item appears twice; put it on one line');
  }
}
