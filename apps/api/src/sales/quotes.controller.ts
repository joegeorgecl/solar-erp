import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma, QuoteStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { startOfDay } from '../common/dates';
import { plain, round2 } from '../common/decimal';
import { nextCode } from '../common/numbering';
import { ensureIds } from '../company/helpers';
import { WaSender } from '../whatsapp/wa-sender';
import { rupees, waAuto } from '../whatsapp/wa';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { notify, usersWithPermission } from '../common/notify';
import { currentBook } from './products.controller';
import { assertCanMoveTo } from './closing';
import { winLead } from './orders.controller';
import { leadScope } from './scope';
import { quotaUse } from '../docs/subsidy';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const VIEW = ['leads.view_all', 'leads.view_team', 'leads.view_own'];

class ItemDto {
  @IsOptional() @nullable() @IsUUID() productId?: string | null;
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional() @nullable() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(20) hsn?: string | null;
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty: number;
  @IsOptional() @IsString() @MaxLength(20) unit?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitPrice: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) taxRate: number;
}

class QuoteFields {
  @IsOptional() @nullable() @IsString() @MaxLength(200) title?: string | null;
  @IsOptional() @nullable() @IsDateString() validUntil?: string | null;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) discountPct: number;
  @IsOptional() @nullable() @IsString() @MaxLength(4000) notes?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(8000) terms?: string | null;
  /** Proposal figures: expected generation a day, KSEB fees and the subsidy the customer should get back. */
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000) unitsPerDay?: number | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) ksebCharges?: number | null;
  @IsOptional() @nullable() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) subsidyAmount?: number | null;
  @IsArray() @ArrayNotEmpty({ message: 'Add at least one item' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ItemDto) items: ItemDto[];
}

class CreateQuoteDto extends QuoteFields {
  @IsUUID() leadId: string;
}

class NoteDto {
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

class AcceptDto {
  @IsOptional() @IsBoolean() markWon?: boolean;
}

class DeclineDto {
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

class ListQuery {
  @IsOptional() @IsIn(Object.values(QuoteStatus)) status?: QuoteStatus;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsString() q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

/** Line totals, discount and GST. The server always works these out; the browser's numbers are only a preview. */
export function computeTotals(items: { qty: number; unitPrice: number; taxRate: number }[], discountPct: number) {
  const f = 1 - discountPct / 100;
  let subtotal = 0;
  let taxTotal = 0;
  for (const it of items) {
    const amount = round2(it.qty * it.unitPrice);
    subtotal += amount;
    taxTotal += round2(amount * f * (it.taxRate / 100));
  }
  subtotal = round2(subtotal);
  const discountAmount = round2(subtotal * (discountPct / 100));
  taxTotal = round2(taxTotal);
  return { subtotal, discountAmount, taxTotal, total: round2(subtotal - discountAmount + taxTotal) };
}

const listSelect = {
  id: true, number: true, title: true, status: true, total: true, discountPct: true, approvalRequired: true, validUntil: true, createdAt: true, sentAt: true,
  lead: { select: { id: true, code: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.QuoteSelect;

const EDITABLE: QuoteStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'];
const inr = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

@RequireModule('sales')
@Controller('sales/quotes')
export class QuotesController {
  constructor(private prisma: PrismaService, private sender: WaSender) {}

  @Get()
  @RequirePermissions(...VIEW)
  list(@Auth() auth: AuthContext, @Query() q: ListQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const base: Prisma.QuoteWhereInput = { lead: await leadScope(tx, auth), ...(q.leadId && { leadId: q.leadId }) };
      if (q.q?.trim()) {
        const s = q.q.trim();
        base.OR = [
          { number: { contains: s, mode: 'insensitive' } },
          { title: { contains: s, mode: 'insensitive' } },
          { lead: { name: { contains: s, mode: 'insensitive' } } },
          { lead: { code: { contains: s, mode: 'insensitive' } } },
        ];
      }
      const page = q.page ?? 1;
      const where = { ...base, ...(q.status && { status: q.status }) };
      const [items, total, counts] = await Promise.all([
        tx.quote.findMany({ where, select: listSelect, orderBy: { createdAt: 'desc' }, skip: (page - 1) * 50, take: 50 }),
        tx.quote.count({ where }),
        tx.quote.groupBy({ by: ['status'], where: base, _count: true }),
      ]);
      return plain({ items, total, page, pageSize: 50, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) });
    });
  }

/** The caller's discount limit, so the editor can warn before saving. Declared before :id so it isn't read as an id. */
  @Get('my-limit')
  @RequirePermissions('quotes.create')
  myLimit(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => ({ limit: await this.discountLimit(tx, auth) }));
  }

  @Get(':id')
  @RequirePermissions(...VIEW)
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      const full = await tx.quote.findUniqueOrThrow({
        where: { id },
        include: {
          items: { orderBy: { sortOrder: 'asc' } },
          lead: { select: { id: true, code: true, name: true, phone: true, email: true, address: true, city: true, pincode: true, stage: { select: { name: true, kind: true } } } },
          createdBy: { select: { id: true, name: true, email: true, phone: true } },
          approvedBy: { select: { id: true, name: true } },
          approvals: {
            orderBy: { createdAt: 'desc' },
            include: { requestedBy: { select: { id: true, name: true } }, decidedBy: { select: { id: true, name: true } } },
          },
        },
      });
      const company = await tx.company.findUniqueOrThrow({
        where: { id: auth.companyId },
        select: { name: true, code: true, email: true, phone: true, address: true, gstin: true, proposalSettings: true },
      });
      const limit = await this.discountLimit(tx, auth);
      return plain({ ...full, company, myLimit: limit, canChange: this.canChange(auth, quote), canEdit: this.canChange(auth, quote) && EDITABLE.includes(quote.status) });
    });
  }

  @Post()
  @RequirePermissions('quotes.create')
  create(@Auth() auth: AuthContext, @Body() dto: CreateQuoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id: dto.leadId }] }, select: { id: true } });
      if (!lead) throw new NotFoundException('Lead not found');
      await ensureIds(tx.product, dto.items.map((i) => i.productId).filter((x): x is string => !!x), 'product');
      const company = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { quoteTerms: true, quoteValidityDays: true } });
      const limit = await this.discountLimit(tx, auth);
      const number = await nextCode(tx, auth.companyId, 'quote', auth.timezone);
      const validUntil =
        dto.validUntil !== undefined
          ? dto.validUntil && new Date(dto.validUntil)
          : startOfDay(auth.timezone, new Date(Date.now() + company.quoteValidityDays * 86_400_000));
      const q = await tx.quote.create({
        data: {
          companyId: auth.companyId,
          number,
          leadId: dto.leadId,
          createdById: auth.id,
          ...(await this.priced(tx, auth, dto, limit)),
          validUntil,
          terms: dto.terms !== undefined ? dto.terms?.trim() || null : company.quoteTerms,
        },
      });
      await this.log(tx, auth, dto.leadId, `Quote ${q.number} created: ${inr(q.total.toNumber())}`, { quoteId: q.id, number: q.number, event: 'created' });
      return plain(q);
    });
  }

  /** Changing a quote sends it back to draft; any approval already asked for is withdrawn. */
  @Patch(':id')
  @RequirePermissions('quotes.create')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: QuoteFields) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      this.mustChange(auth, quote);
      if (!EDITABLE.includes(quote.status)) throw new BadRequestException('A quote that has been sent can no longer be changed. Make a copy to revise it.');
      await ensureIds(tx.product, dto.items.map((i) => i.productId).filter((x): x is string => !!x), 'product');
      const limit = await this.discountLimit(tx, auth);
      await tx.approvalRequest.updateMany({ where: { quoteId: id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      await tx.quoteItem.deleteMany({ where: { quoteId: id } });
      const q = await tx.quote.update({
        where: { id },
        data: {
          ...(await this.priced(tx, auth, dto, limit)),
          ...(dto.validUntil !== undefined && { validUntil: dto.validUntil ? new Date(dto.validUntil) : null }),
          ...(dto.terms !== undefined && { terms: dto.terms?.trim() || null }),
          status: 'DRAFT',
          approvedById: null,
          approvedAt: null,
        },
      });
      return plain(q);
    });
  }

  @Post(':id/request-approval')
  @RequirePermissions('quotes.create')
  requestApproval(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      this.mustChange(auth, quote);
      if (!quote.approvalRequired) throw new BadRequestException('This quote is within your limits and needs no approval');
      if (quote.status !== 'DRAFT' && quote.status !== 'REJECTED') throw new BadRequestException('Approval can only be asked for a draft quote');
      const limit = await this.discountLimit(tx, auth);
      const items = await tx.quoteItem.findMany({ where: { quoteId: id } });
      const f = 1 - quote.discountPct.toNumber() / 100;
      const belowFloor = items
        .filter((i) => i.floorPrice && round2(i.unitPrice.toNumber() * f) < i.floorPrice.toNumber())
        .map((i) => ({ name: i.name, price: round2(i.unitPrice.toNumber() * f), floor: i.floorPrice!.toNumber() }));
      await tx.approvalRequest.create({
        data: {
          companyId: auth.companyId, type: 'QUOTE_DISCOUNT', quoteId: id, requestedById: auth.id, note: dto.note?.trim() || null,
          data: { discountPct: quote.discountPct.toNumber(), limit, total: quote.total.toNumber(), belowFloor },
        },
      });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: quote.leadId }, select: { code: true, name: true } });
      await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'quotes.approve'), {
        kind: 'approval_requested', title: `Quote to approve: ${quote.number} for ${lead.name}`,
        body: `${belowFloor.length ? `${belowFloor.length} item(s) below floor price · ` : ''}${quote.discountPct}% discount · from ${auth.name}`, link: '/sales/approvals',
      });
      const q = await tx.quote.update({ where: { id }, data: { status: 'PENDING_APPROVAL' } });
      await this.log(tx, auth, quote.leadId, `Approval asked for ${quote.number} (${quote.discountPct}% discount${belowFloor.length ? ', below floor price' : ''})`, { quoteId: id, number: quote.number, event: 'approval_requested' });
      return plain(q);
    });
  }

  @Post(':id/send')
  @RequirePermissions('quotes.create')
  async send(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const { q, wa } = await this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      this.mustChange(auth, quote);
      this.mustBeReady(quote, ['DRAFT', 'APPROVED']);
      const q = await tx.quote.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } });
      await this.log(tx, auth, quote.leadId, `Quote ${quote.number} sent: ${inr(quote.total.toNumber())}`, { quoteId: id, number: quote.number, event: 'sent' });
      const lead = await tx.lead.update({ where: { id: quote.leadId }, data: { lastActivityAt: new Date() }, select: { id: true, name: true, phone: true } });
      const kw = quote.capacityKw ? `${Number(quote.capacityKw)} kW` : 'rooftop';
      const wa = await waAuto(tx, auth.companyId, 'quote_sent', { phone: lead.phone, name: lead.name, leadId: lead.id }, { name: lead.name, quote_number: quote.number, amount: rupees(quote.total.toNumber()), capacity: kw });
      return { q: plain(q), wa };
    });
    if (wa) this.sender.kick();
    return q;
  }

  /** The customer said yes. Optionally closes the lead as won, with the quote total as its value. */
  @Post(':id/accept')
  @RequirePermissions('quotes.create')
  accept(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AcceptDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      this.mustChange(auth, quote);
      this.mustBeReady(quote, ['DRAFT', 'APPROVED', 'SENT']);
      if (dto.markWon) await assertCanMoveTo(tx, auth.companyId, { kind: 'WON' });
      const q = await tx.quote.update({ where: { id }, data: { status: 'ACCEPTED', decidedAt: new Date() } });
      await this.log(tx, auth, quote.leadId, `Customer accepted ${quote.number}: ${inr(quote.total.toNumber())}`, { quoteId: id, number: quote.number, event: 'accepted' });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: quote.leadId }, include: { stage: true } });
      if (dto.markWon && lead.stage.kind !== 'WON') await winLead(tx, auth.companyId, auth.id, lead.id, q);
      else await tx.lead.update({ where: { id: lead.id }, data: { estimatedValue: Math.round(quote.total.toNumber()), wonKw: quote.capacityKw, lastActivityAt: new Date() } });
      return plain(q);
    });
  }

  @Post(':id/decline')
  @RequirePermissions('quotes.create')
  decline(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeclineDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      this.mustChange(auth, quote);
      if (!['DRAFT', 'APPROVED', 'SENT'].includes(quote.status)) throw new BadRequestException('This quote cannot be marked as declined now');
      const q = await tx.quote.update({ where: { id }, data: { status: 'DECLINED', decidedAt: new Date(), declineReason: dto.reason?.trim() || null } });
      await this.log(tx, auth, quote.leadId, `Customer declined ${quote.number}${dto.reason ? `: ${dto.reason}` : ''}`, { quoteId: id, number: quote.number, event: 'declined' });
      return plain(q);
    });
  }

  /** A new draft with the same lines: how a sent quote gets revised. */
  @Post(':id/duplicate')
  @RequirePermissions('quotes.create')
  duplicate(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await this.find(tx, auth, id);
      const src = await tx.quote.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
      const limit = await this.discountLimit(tx, auth);
      const company = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { quoteValidityDays: true } });
      const number = await nextCode(tx, auth.companyId, 'quote', auth.timezone);
      const q = await tx.quote.create({
        data: {
          companyId: auth.companyId, number, leadId: src.leadId, createdById: auth.id,
          title: src.title, discountPct: src.discountPct, subtotal: src.subtotal, discountAmount: src.discountAmount, taxTotal: src.taxTotal, total: src.total,
          capacityKw: src.capacityKw, unitsPerDay: src.unitsPerDay, ksebCharges: src.ksebCharges, subsidyAmount: src.subsidyAmount,
          approvalRequired:
            src.discountPct.toNumber() > limit ||
            (!auth.permissions.has('quotes.approve') &&
              src.items.some((i) => i.floorPrice && round2(i.unitPrice.toNumber() * (1 - src.discountPct.toNumber() / 100)) < i.floorPrice.toNumber())),
          notes: src.notes, terms: src.terms,
          validUntil: startOfDay(auth.timezone, new Date(Date.now() + company.quoteValidityDays * 86_400_000)),
          items: {
            create: src.items.map(({ id: _i, quoteId: _q, ...it }) => it),
          },
        },
      });
      await this.log(tx, auth, src.leadId, `Quote ${number} created as a copy of ${src.number}`, { quoteId: q.id, number, event: 'created' });
      return plain(q);
    });
  }

  @Delete(':id')
  @RequirePermissions('quotes.create')
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const quote = await this.find(tx, auth, id);
      this.mustChange(auth, quote);
      if (!['DRAFT', 'REJECTED', 'PENDING_APPROVAL'].includes(quote.status)) {
        throw new BadRequestException('Only quotes that were never sent can be deleted');
      }
      await tx.quote.delete({ where: { id } });
      await this.log(tx, auth, quote.leadId, `Quote ${quote.number} deleted`, { number: quote.number, event: 'deleted' });
      return { ok: true };
    });
  }

  // ── helpers ──

  private async find(tx: Tx, auth: AuthContext, id: string) {
    const q = await tx.quote.findFirst({ where: { id, lead: await leadScope(tx, auth) } });
    if (!q) throw new NotFoundException('Quote not found');
    return q;
  }

  /** The person who made it, or someone who can approve quotes. */
  private canChange(auth: AuthContext, q: { createdById: string }) {
    return q.createdById === auth.id || auth.permissions.has('quotes.approve');
  }

  private mustChange(auth: AuthContext, q: { createdById: string }) {
    if (!this.canChange(auth, q)) throw new ForbiddenException('Only the person who made this quote, or an approver, can change it');
  }

  private mustBeReady(q: { status: QuoteStatus; approvalRequired: boolean }, from: QuoteStatus[]) {
    if (q.approvalRequired && q.status !== 'APPROVED' && !['SENT'].includes(q.status)) {
      throw new BadRequestException('This quote needs approval first (discount above your limit or a price below the floor)');
    }
    if (!from.includes(q.status)) throw new BadRequestException(`This can't be done to a quote that is ${q.status.toLowerCase().replace('_', ' ')}`);
  }

  /** Highest discount % this person may give without approval. Approvers have no limit. */
  async discountLimit(tx: Tx, auth: AuthContext) {
    if (auth.permissions.has('quotes.approve')) return 100;
    const roles = await tx.userRole.findMany({ where: { userId: auth.id }, select: { role: { select: { maxDiscount: true, isSystem: true } } } });
    return Math.max(0, ...roles.map((r) => (r.role.isSystem ? 100 : r.role.maxDiscount)));
  }

  /**
   * Totals, kW and the approval check. Floor prices and kW come from today's price book and the product,
   * and are stored on each line so the quote keeps the rules it was made under.
   */
  private async priced(tx: Tx, auth: AuthContext, dto: QuoteFields, limit: number) {
    const ids = [...new Set(dto.items.map((i) => i.productId).filter((x): x is string => !!x))];
    const [book, products] = await Promise.all([
      currentBook(tx, auth.timezone),
      tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, capacityKw: true } }),
    ]);
    const floor = new Map(book?.items.map((i) => [i.productId, i.floorPrice?.toNumber() ?? null]) ?? []);
    const kw = new Map(products.map((p) => [p.id, p.capacityKw?.toNumber() ?? null]));
    const lines = dto.items.map((it) => ({ ...it, floorPrice: it.productId ? floor.get(it.productId) ?? null : null, capacityKw: it.productId ? kw.get(it.productId) ?? null : null }));
    const f = 1 - dto.discountPct / 100;
    const belowFloor = lines.filter((l) => l.floorPrice != null && round2(l.unitPrice * f) < l.floorPrice);
    const hasKw = lines.some((l) => l.capacityKw != null);
    const capacityKw = hasKw ? Math.round(lines.reduce((s, l) => s + (l.capacityKw ?? 0) * l.qty, 0) * 1000) / 1000 : null;
    return {
      title: dto.title?.trim() || null,
      discountPct: dto.discountPct,
      notes: dto.notes?.trim() || null,
      approvalRequired: dto.discountPct > limit || (belowFloor.length > 0 && !auth.permissions.has('quotes.approve')),
      capacityKw,
      // Left out: about 4 units a day for each kW, a fair figure for Indian rooftops.
      unitsPerDay: dto.unitsPerDay !== undefined ? dto.unitsPerDay : capacityKw != null ? Math.round(capacityKw * 4 * 100) / 100 : null,
      ksebCharges: dto.ksebCharges ?? null,
      subsidyAmount: dto.subsidyAmount ?? null,
      ...computeTotals(dto.items, dto.discountPct),
      items: { create: this.items(lines, auth.companyId) },
    };
  }

  private items(items: (ItemDto & { floorPrice: number | null; capacityKw: number | null })[], companyId: string) {
    return items.map((it, i) => ({
      companyId,
      floorPrice: it.floorPrice,
      capacityKw: it.capacityKw,
      productId: it.productId ?? null,
      name: it.name.trim(),
      description: it.description?.trim() || null,
      hsn: it.hsn?.trim() || null,
      qty: it.qty,
      unit: it.unit?.trim() || 'Nos',
      unitPrice: it.unitPrice,
      taxRate: it.taxRate,
      sortOrder: i,
    }));
  }

  private log(tx: Tx, auth: AuthContext, leadId: string, remark: string, data: object) {
    return tx.leadActivity.create({ data: { companyId: auth.companyId, leadId, userId: auth.id, type: 'QUOTE', remark, data } });
  }
}

/** Which kinds of request a person may decide. */
const DECIDES: Record<string, string> = { QUOTE_DISCOUNT: 'quotes.approve', ORDER_CLOSURE: 'orders.approve', SUBSIDY_ROOM: 'orders.approve' };

class SubsidyRoomDto {
  @IsUUID() leadId: string;
  @IsUUID() schemeId: string;
  @IsString() @MinLength(3) @MaxLength(500) note: string;
}
const decidable = (auth: AuthContext) => Object.keys(DECIDES).filter((t) => auth.permissions.has(DECIDES[t]));

@RequireModule('sales')
@Controller('sales/approvals')
export class ApprovalsController {
  constructor(private prisma: PrismaService) {}

  /** Approvers see the kinds of request they can decide, plus their own; everyone else sees only their own. */
  @Get()
  @RequirePermissions('quotes.create', 'quotes.approve', 'orders.approve', 'leads.edit')
  list(@Auth() auth: AuthContext, @Query('status') status?: string, @Query('type') type?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const types = decidable(auth);
      const items = await tx.approvalRequest.findMany({
        where: {
          OR: [{ requestedById: auth.id }, ...(types.length ? [{ type: { in: types } }] : [])],
          ...(status === 'pending' && { status: 'PENDING' }),
          ...(status === 'decided' && { status: { not: 'PENDING' } }),
          ...(type && { type }),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: {
          requestedBy: { select: { id: true, name: true } },
          decidedBy: { select: { id: true, name: true } },
          quote: { select: { id: true, number: true, total: true, discountPct: true, discountAmount: true, capacityKw: true, lead: { select: { id: true, code: true, name: true } } } },
          lead: { select: { id: true, code: true, name: true, phone: true, city: true } },
        },
      });
      return plain({ items: items.map((a) => ({ ...a, canDecide: types.includes(a.type) })), canDecide: types.length > 0, types });
    });
  }

  /** Number of requests waiting, for the badge in the menu. */
  /** Subsidy schemes with this period's places, so sales can see whether a customer still fits. */
  @Get('subsidy-schemes')
  subsidySchemes(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const rows = await tx.subsidyScheme.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
      const out = [];
      for (const s of rows) out.push({ id: s.id, name: s.name, slabs: s.slabs, maxAmount: s.maxAmount, maxKw: s.maxKw, quota: await quotaUse(tx, s) });
      return plain(out);
    });
  }

  /** Ask for one more place on a scheme whose places for the period are used up. */
  @Post('subsidy-room')
  subsidyRoom(@Auth() auth: AuthContext, @Body() dto: SubsidyRoomDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id: dto.leadId }] } });
      if (!lead) throw new NotFoundException('Lead not found');
      const s = await tx.subsidyScheme.findFirst({ where: { id: dto.schemeId, active: true } });
      if (!s) throw new BadRequestException('Pick an active subsidy scheme');
      const use = await quotaUse(tx, s);
      if (!use.full) throw new BadRequestException(`${s.name} still has room (${use.used ?? 0} of ${use.limit ?? 'no limit'} used); no approval is needed`);
      if (await tx.approvalRequest.findFirst({ where: { type: 'SUBSIDY_ROOM', leadId: lead.id, status: { in: ['PENDING', 'APPROVED'] }, data: { path: ['schemeId'], equals: s.id } } })) {
        throw new BadRequestException('This lead already has a request for this scheme');
      }
      const req = await tx.approvalRequest.create({
        data: { companyId: auth.companyId, type: 'SUBSIDY_ROOM', leadId: lead.id, requestedById: auth.id, note: dto.note.trim(), data: { schemeId: s.id, scheme: s.name, used: use.used, limit: use.limit } },
      });
      await tx.leadActivity.create({ data: { companyId: auth.companyId, leadId: lead.id, userId: auth.id, type: 'QUOTE', remark: `Asked for subsidy room on ${s.name}: ${dto.note.trim()}`, data: { event: 'subsidy_room', approvalId: req.id } } });
      await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'orders.approve'), { kind: 'approval', title: `Subsidy room: ${lead.code} ${lead.name}`, body: `${s.name} is full (${use.used}/${use.limit}). ${dto.note.trim()}`, link: '/sales/approvals' });
      return req;
    });
  }

  @Get('count')
  @RequirePermissions('quotes.approve', 'orders.approve')
  count(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => ({ pending: await tx.approvalRequest.count({ where: { status: 'PENDING', type: { in: decidable(auth) } } }) }));
  }

  @Post(':id/decide')
  @RequirePermissions('quotes.approve', 'orders.approve')
  decide(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const req = await tx.approvalRequest.findUnique({ where: { id }, include: { quote: true, lead: true } });
      if (!req) throw new NotFoundException('Approval request not found');
      if (!decidable(auth).includes(req.type)) throw new ForbiddenException('You cannot decide this kind of request');
      if (req.status !== 'PENDING') throw new BadRequestException('This request has already been decided');
      const now = new Date();
      const note = dto.note?.trim() || null;
      await tx.approvalRequest.update({
        where: { id },
        data: { status: dto.approve ? 'APPROVED' : 'REJECTED', decidedById: auth.id, decidedAt: now, decisionNote: note },
      });
      const verdict = dto.approve ? 'approved' : 'rejected';

      if (req.type === 'ORDER_CLOSURE' && req.lead) {
        if (dto.approve) await winLead(tx, auth.companyId, auth.id, req.lead.id, req.quote);
        else await tx.lead.update({ where: { id: req.lead.id }, data: { closurePending: false } });
        await tx.leadActivity.create({
          data: {
            companyId: auth.companyId, leadId: req.lead.id, userId: auth.id, type: 'QUOTE',
            remark: `Order closure ${verdict}${note ? `: ${note}` : ''}`, data: { event: dto.approve ? 'order_closed' : 'closure_rejected', approvalId: id },
          },
        });
        await notify(tx, auth.companyId, auth.id, [req.requestedById, req.lead.assignedToId], {
          kind: 'approval_decided', title: `Order closure ${verdict}: ${req.lead.code} ${req.lead.name}`, body: note ? `${auth.name}: ${note}` : `By ${auth.name}`, link: `/sales/leads/${req.lead.id}`,
        });
      } else if (req.type === 'SUBSIDY_ROOM' && req.lead) {
        const d = req.data as { scheme?: string };
        await tx.leadActivity.create({ data: { companyId: auth.companyId, leadId: req.lead.id, userId: auth.id, type: 'QUOTE', remark: `Subsidy room on ${d.scheme ?? 'the scheme'} ${verdict}${note ? `: ${note}` : ''}`, data: { event: `subsidy_room_${verdict}`, approvalId: id } } });
        await notify(tx, auth.companyId, auth.id, [req.requestedById, req.lead.assignedToId], {
          kind: 'approval_decided', title: `Subsidy room ${verdict}: ${req.lead.code} ${req.lead.name}`, body: note ? `${auth.name}: ${note}` : `By ${auth.name}`, link: `/sales/leads/${req.lead.id}`,
        });
      } else if (req.quote) {
        await tx.quote.update({
          where: { id: req.quote.id },
          data: dto.approve ? { status: 'APPROVED', approvedById: auth.id, approvedAt: now } : { status: 'REJECTED' },
        });
        await tx.leadActivity.create({
          data: {
            companyId: auth.companyId, leadId: req.quote.leadId, userId: auth.id, type: 'QUOTE',
            remark: `${req.quote.number} ${verdict}${note ? `: ${note}` : ''}`,
            data: { quoteId: req.quote.id, number: req.quote.number, event: verdict },
          },
        });
        await notify(tx, auth.companyId, auth.id, [req.requestedById], {
          kind: 'approval_decided', title: `Quote ${req.quote.number} ${verdict}`, body: note ? `${auth.name}: ${note}` : `By ${auth.name}`, link: `/sales/quotes/${req.quote.id}`,
        });
      }
      return { ok: true };
    });
  }
}
