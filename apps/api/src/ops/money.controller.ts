import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ClaimKind, Prisma } from '@prisma/client';
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { ownsKey } from '../common/files.controller';
import { notify, usersWithPermission } from '../common/notify';
import { WaSender } from '../whatsapp/wa-sender';
import { rupees, waAuto } from '../whatsapp/wa';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { event, PaymentStage, projectScope, syncPaymentSteps } from './workflow';

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const inr = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const person = { select: { id: true, name: true } } as const;
const projectRef = { select: { id: true, code: true, name: true, city: true } } as const;

class PaymentDto {
  @IsOptional() @nullable() @IsString() @MaxLength(40) stageKey?: string | null;
  @IsOptional() @IsBoolean() refund?: boolean;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) amount: number;
  @IsIn(['cash', 'upi', 'bank', 'cheque', 'loan']) mode: string;
  @IsOptional() @nullable() @IsString() @MaxLength(80) reference?: string | null;
  @Matches(DATE) receivedOn: string;
  @IsOptional() @nullable() @IsString() @MaxLength(200) proofKey?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(500) note?: string | null;
}

class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

class ReverseDto {
  @IsString() @MinLength(3) @MaxLength(500) note: string;
}

class PaymentQuery {
  @IsOptional() @IsIn(['pending', 'confirmed', 'rejected', 'all']) status?: string;
  @IsOptional() @IsUUID() projectId?: string;
}

class ClaimDto {
  @IsIn(['EXPENSE', 'ADVANCE', 'SUBCONTRACT', 'EARNING']) kind: ClaimKind;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @nullable() @IsString() @MaxLength(120) payee?: string | null;
  @IsOptional() @nullable() @IsUUID() projectId?: string | null;
  @IsString() @MinLength(1) @MaxLength(60) category: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) amount: number;
  @Matches(DATE) spentOn: string;
  @IsOptional() @nullable() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @nullable() @IsString() @MaxLength(200) billKey?: string | null;
}

class PayDto {
  @IsOptional() @IsString() @MaxLength(80) reference?: string;
}

class ClaimQuery {
  @IsOptional() @IsIn(['mine', 'approve', 'pay', 'all']) view?: string;
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'PAID']) status?: string;
  @IsOptional() @IsIn(['EXPENSE', 'ADVANCE', 'SUBCONTRACT', 'EARNING']) kind?: string;
  @IsOptional() @IsUUID() userId?: string;
}

export const KIND_LABEL: Record<ClaimKind, string> = { EXPENSE: 'Expense', ADVANCE: 'Advance', SUBCONTRACT: 'Subcontractor bill', EARNING: 'Earning' };

/**
 * Advance balance per person: advances paid out, less expenses approved or paid since (expenses are taken from the advance first).
 * Positive = the person still holds company money.
 */
export async function advanceBalances(tx: Tx, userIds?: string[]) {
  const rows = await tx.claim.groupBy({
    by: ['userId', 'kind', 'status'],
    where: { kind: { in: ['ADVANCE', 'EXPENSE'] }, status: { in: ['APPROVED', 'PAID'] }, ...(userIds && { userId: { in: userIds } }) },
    _sum: { amount: true },
  });
  const out = new Map<string, { advances: number; expenses: number; balance: number }>();
  for (const r of rows) {
    const o = out.get(r.userId) ?? { advances: 0, expenses: 0, balance: 0 };
    const amt = r._sum.amount?.toNumber() ?? 0;
    if (r.kind === 'ADVANCE' && r.status === 'PAID') o.advances += amt;
    if (r.kind === 'EXPENSE') o.expenses += amt;
    o.balance = Math.round((o.advances - o.expenses) * 100) / 100;
    out.set(r.userId, o);
  }
  return out;
}

@RequireModule('operations')
@Controller('ops')
export class MoneyController {
  constructor(private prisma: PrismaService, private sender: WaSender) {}

  // ── Customer payments ──

  @Get('payments')
  @RequirePermissions('payments.log', 'payments.confirm')
  payments(@Auth() auth: AuthContext, @Query() q: PaymentQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const status = q.status === 'all' ? {} : { status: (q.status ?? 'pending').toUpperCase() as 'PENDING' };
      const where: Prisma.CustomerPaymentWhereInput = { AND: [status, q.projectId ? { projectId: q.projectId } : {}, { project: projectScope(auth) }] };
      const [items, pending] = await Promise.all([
        tx.customerPayment.findMany({ where, orderBy: [{ receivedOn: 'desc' }, { createdAt: 'desc' }], take: 300, include: { project: projectRef, loggedBy: person, decidedBy: person } }),
        tx.customerPayment.aggregate({ where: { status: 'PENDING', project: projectScope(auth) }, _sum: { amount: true }, _count: true }),
      ]);
      return plain({ items, pending: { count: pending._count, amount: pending._sum.amount ?? 0 }, canConfirm: auth.permissions.has('payments.confirm') });
    });
  }

  @Post('projects/:id/payments')
  @RequirePermissions('payments.log')
  async logPayment(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PaymentDto) {
    const { pay, wa } = await this.prisma.tenant(auth.companyId, async (tx) => {
      const p = await tx.project.findFirst({ where: { AND: [projectScope(auth), { id }] } });
      if (!p) throw new NotFoundException('Project not found');
      if (p.status === 'CANCELLED' && !dto.refund) throw new BadRequestException('The project is cancelled; only refunds can be logged');
      const plan = p.paymentPlan as unknown as PaymentStage[];
      if (dto.stageKey && !plan.some((s) => s.key === dto.stageKey)) throw new BadRequestException('Unknown payment stage');
      if (dto.proofKey && !ownsKey(auth.companyId, dto.proofKey)) throw new BadRequestException('Unknown proof file');
      // Accounts logging a payment themselves confirms it at once.
      const confirm = auth.permissions.has('payments.confirm');
      const pay = await tx.customerPayment.create({
        data: {
          companyId: auth.companyId, projectId: id, stageKey: dto.stageKey ?? null, refund: !!dto.refund, amount: dto.amount, mode: dto.mode,
          reference: dto.reference?.trim() || null, receivedOn: new Date(dto.receivedOn + 'T00:00:00Z'), proofKey: dto.proofKey ?? null, note: dto.note?.trim() || null,
          loggedById: auth.id, ...(confirm && { status: 'CONFIRMED', decidedById: auth.id, decidedAt: new Date() }),
        },
      });
      const what = `${dto.refund ? 'Refund' : 'Payment'} of ${inr(dto.amount)} by ${dto.mode}`;
      await event(tx, auth.companyId, id, auth.id, `${what} ${confirm ? 'recorded' : 'logged, waiting for accounts'}`);
      if (confirm) await syncPaymentSteps(tx, auth.companyId, id, auth.id);
      else await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'payments.confirm'), { kind: 'payment', title: `Confirm ${what.toLowerCase()}`, body: `${p.code} · ${p.name} · from ${auth.name}`, link: '/ops/payments' });
      const wa = confirm && !dto.refund && (await this.waPaid(tx, auth, p, dto.amount));
      return { pay: plain(pay), wa };
    });
    if (wa) this.sender.kick();
    return pay;
  }

  /** Thank the customer on WhatsApp for a confirmed payment, if that automatic message is on. */
  private waPaid(tx: Tx, auth: AuthContext, p: { name: string; phone: string; code: string; leadId: string | null }, amount: number) {
    return waAuto(tx, auth.companyId, 'payment_confirmed', { phone: p.phone, name: p.name, leadId: p.leadId }, { name: p.name, amount: rupees(amount), project: p.code });
  }

  @Post('payments/:id/decide')
  @RequirePermissions('payments.confirm')
  async decidePayment(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    const wa = await this.prisma.tenant(auth.companyId, async (tx) => {
      const pay = await tx.customerPayment.findUnique({ where: { id }, include: { project: true } });
      if (!pay) throw new NotFoundException('Payment not found');
      if (pay.status !== 'PENDING') throw new BadRequestException('This payment was already decided');
      if (!dto.approve && !dto.note?.trim()) throw new BadRequestException('Say why it is rejected');
      await tx.customerPayment.update({ where: { id }, data: { status: dto.approve ? 'CONFIRMED' : 'REJECTED', decidedById: auth.id, decidedAt: new Date(), decisionNote: dto.note?.trim() || null } });
      const what = `${pay.refund ? 'Refund' : 'Payment'} of ${inr(pay.amount.toNumber())}`;
      await event(tx, auth.companyId, pay.projectId, auth.id, `${what} ${dto.approve ? 'confirmed' : `rejected: ${dto.note!.trim()}`}`);
      await notify(tx, auth.companyId, auth.id, [pay.loggedById], { kind: 'payment', title: `${what} ${dto.approve ? 'confirmed' : 'rejected'}`, body: `${pay.project.code} · ${pay.project.name}${dto.note ? ` · ${dto.note}` : ''}`, link: `/ops/projects/${pay.projectId}?tab=payments` });
      if (dto.approve) await syncPaymentSteps(tx, auth.companyId, pay.projectId, auth.id);
      return dto.approve && !pay.refund && (await this.waPaid(tx, auth, pay.project, pay.amount.toNumber()));
    });
    if (wa) this.sender.kick();
    return { ok: true };
  }

  /** A confirmed payment that bounced or was entered by mistake. Payment steps follow the new total. */
  @Post('payments/:id/reverse')
  @RequirePermissions('payments.confirm')
  reverse(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReverseDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const pay = await tx.customerPayment.findUnique({ where: { id } });
      if (!pay) throw new NotFoundException('Payment not found');
      if (pay.status !== 'CONFIRMED') throw new BadRequestException('Only a confirmed payment can be reversed');
      await tx.customerPayment.update({ where: { id }, data: { status: 'REJECTED', decidedById: auth.id, decidedAt: new Date(), decisionNote: `Reversed: ${dto.note.trim()}` } });
      await event(tx, auth.companyId, pay.projectId, auth.id, `Payment of ${inr(pay.amount.toNumber())} reversed: ${dto.note.trim()}`);
      await syncPaymentSteps(tx, auth.companyId, pay.projectId, auth.id);
      return { ok: true };
    });
  }

  // ── Claims and payouts ──

  @Get('claims')
  claims(@Auth() auth: AuthContext, @Query() q: ClaimQuery) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const view = q.view ?? 'mine';
      const can = (k: string) => auth.permissions.has(k);
      if (view === 'approve' && !can('claims.approve')) throw new ForbiddenException('You cannot approve claims');
      if (view === 'pay' && !can('claims.pay')) throw new ForbiddenException('You cannot pay claims');
      if (view === 'all' && !can('claims.approve') && !can('claims.pay')) throw new ForbiddenException('You can see only your own claims');
      const who: Prisma.ClaimWhereInput =
        view === 'mine' ? { OR: [{ userId: auth.id }, { createdById: auth.id }] }
        : view === 'approve' ? { status: 'PENDING' }
        : view === 'pay' ? { status: 'APPROVED' }
        : {};
      const where: Prisma.ClaimWhereInput = {
        AND: [who, q.status && view !== 'approve' && view !== 'pay' ? { status: q.status as 'PENDING' } : {}, q.kind ? { kind: q.kind as ClaimKind } : {}, q.userId ? { userId: q.userId } : {}],
      };
      const [items, counts] = await Promise.all([
        tx.claim.findMany({ where, orderBy: [{ spentOn: 'desc' }, { createdAt: 'desc' }], take: 300, include: { user: person, decidedBy: person, project: projectRef } }),
        Promise.all([
          can('claims.approve') ? tx.claim.count({ where: { status: 'PENDING' } }) : 0,
          can('claims.pay') ? tx.claim.count({ where: { status: 'APPROVED' } }) : 0,
        ]),
      ]);
      const balances = await advanceBalances(tx, view === 'mine' ? [auth.id] : [...new Set(items.map((i) => i.userId))]);
      return plain({
        items: items.map((c) => ({ ...c, mine: c.userId === auth.id || c.createdById === auth.id })),
        toApprove: counts[0], toPay: counts[1],
        myAdvance: balances.get(auth.id) ?? { advances: 0, expenses: 0, balance: 0 },
        balances: Object.fromEntries(balances),
        can: { approve: can('claims.approve'), pay: can('claims.pay'), forOthers: can('claims.raise_for_others') },
      });
    });
  }

  @Post('claims')
  createClaim(@Auth() auth: AuthContext, @Body() dto: ClaimDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const forOthers = dto.kind === 'SUBCONTRACT' || dto.kind === 'EARNING' || (dto.userId && dto.userId !== auth.id);
      if (forOthers && !auth.permissions.has('claims.raise_for_others')) {
        throw new ForbiddenException(dto.kind === 'SUBCONTRACT' || dto.kind === 'EARNING' ? 'Only a project manager can record subcontractor bills and earnings' : 'You can claim only for yourself');
      }
      if (dto.kind === 'SUBCONTRACT' && !dto.payee?.trim()) throw new BadRequestException('Name the subcontractor');
      const userId = dto.userId ?? auth.id;
      if (userId !== auth.id && !(await tx.user.findFirst({ where: { id: userId, status: 'ACTIVE' } }))) throw new BadRequestException('That person is not an active user');
      if (dto.projectId && !(await tx.project.findFirst({ where: { AND: [projectScope(auth), { id: dto.projectId }] } }))) throw new BadRequestException('Project not found');
      if (dto.billKey && !ownsKey(auth.companyId, dto.billKey)) throw new BadRequestException('Unknown bill file');
      const c = await tx.claim.create({
        data: {
          companyId: auth.companyId, kind: dto.kind, userId, payee: dto.kind === 'SUBCONTRACT' ? dto.payee!.trim() : null, projectId: dto.projectId ?? null,
          category: dto.category.trim(), amount: dto.amount, spentOn: new Date(dto.spentOn + 'T00:00:00Z'), description: dto.description?.trim() || null,
          billKey: dto.billKey ?? null, createdById: auth.id,
        },
        include: { project: projectRef },
      });
      if (c.projectId) await event(tx, auth.companyId, c.projectId, auth.id, `${KIND_LABEL[c.kind]} of ${inr(dto.amount)} claimed (${c.category})`);
      await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'claims.approve'), {
        kind: 'claim', title: `${KIND_LABEL[c.kind]} to approve: ${inr(dto.amount)}`, body: `${c.payee ?? auth.name} · ${c.category}${c.project ? ` · ${c.project.code}` : ''}`, link: '/ops/claims?view=approve',
      });
      return plain(c);
    });
  }

  @Post('claims/:id/decide')
  @RequirePermissions('claims.approve')
  decideClaim(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Claim not found');
      if (c.status !== 'PENDING') throw new BadRequestException('This claim was already decided');
      if (c.userId === auth.id || c.createdById === auth.id) throw new ForbiddenException('Someone else has to decide your own claim');
      if (!dto.approve && !dto.note?.trim()) throw new BadRequestException('Say why it is rejected');
      await tx.claim.update({ where: { id }, data: { status: dto.approve ? 'APPROVED' : 'REJECTED', decidedById: auth.id, decidedAt: new Date(), decisionNote: dto.note?.trim() || null } });
      const title = `${KIND_LABEL[c.kind]} of ${inr(c.amount.toNumber())} ${dto.approve ? 'approved' : 'rejected'}`;
      await notify(tx, auth.companyId, auth.id, [c.userId, c.createdById], { kind: 'claim', title, body: dto.note?.trim() || c.category, link: '/ops/claims' });
      if (dto.approve) await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'claims.pay'), { kind: 'claim', title: `To pay: ${title.replace(' approved', '')}`, body: c.payee ?? c.category, link: '/ops/claims?view=pay' });
      return { ok: true };
    });
  }

  @Post('claims/:id/pay')
  @RequirePermissions('claims.pay')
  pay(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Claim not found');
      if (c.status !== 'APPROVED') throw new BadRequestException('Only an approved claim can be paid');
      await tx.claim.update({ where: { id }, data: { status: 'PAID', paidAt: new Date(), paidRef: dto.reference?.trim() || null } });
      await notify(tx, auth.companyId, auth.id, [c.userId, c.createdById], { kind: 'claim', title: `${KIND_LABEL[c.kind]} of ${inr(c.amount.toNumber())} paid`, body: dto.reference?.trim() || null, link: '/ops/claims' });
      return { ok: true };
    });
  }

  /** Withdraw your own claim while nobody has decided it. */
  @Delete('claims/:id')
  removeClaim(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Claim not found');
      if (c.createdById !== auth.id) throw new ForbiddenException('Only who raised it can withdraw it');
      if (c.status !== 'PENDING') throw new BadRequestException('It was already decided');
      await tx.claim.delete({ where: { id } });
      return { ok: true };
    });
  }
}
