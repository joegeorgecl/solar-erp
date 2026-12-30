import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Quote } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { plain } from '../common/decimal';
import { ownsKey } from '../common/files.controller';
import { notify, usersWithPermission } from '../common/notify';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { leadScope } from './scope';
import { createProject } from '../ops/workflow';
import { nextCode } from '../common/numbering';
import { checklistOf, cleanDocFiles, docLabel, MAX_FILES_PER_DOC, missingDocs } from './doc-checklist';

class DocDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsString() @MaxLength(200) key: string;
  /** Which file of a paper that needs several (1 = first). */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_FILES_PER_DOC) part?: number;
}

const nullable = () => ValidateIf((_, v) => v !== null && v !== undefined);

/** The KSEB checklist asked at order closure; it goes onto the project. */
class ClosureInfoDto {
  @IsOptional() @nullable() @Matches(/^[0-9+ -]{10,15}$/, { message: 'KSEB phone looks wrong' }) ksebPhone?: string | null;
  @IsOptional() @nullable() @Matches(/^\d{12}$/, { message: 'Aadhaar number is 12 digits' }) aadhaarNumber?: string | null;
  @IsOptional() @nullable() @IsBoolean() ownershipChange?: boolean | null;
  @IsOptional() @nullable() @IsBoolean() nameChange?: boolean | null;
  @IsOptional() @nullable() @IsBoolean() loadChange?: boolean | null;
}

class CloseOrderDto {
  @IsOptional() @ValidateNested() @Type(() => ClosureInfoDto) closure?: ClosureInfoDto;
  @IsOptional() @IsUUID() quoteId?: string;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => DocDto) documents: DocDto[];
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

class ClosureSettingsDto {
  @IsOptional() @IsBoolean() closureApproval?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) closureDocs?: string[];
  /** Names from closureDocs that may be left out. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(120, { each: true }) optionalDocs?: string[];
  /** { name: number of files } for papers that need more than one file. */
  @IsOptional() @IsObject() docFiles?: Record<string, unknown>;
}

const inr = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });

/**
 * Moves a lead to the first "won" stage and records what was sold (value and kW from the quote).
 * Used by Close order, by an approved closure and by "accept quote and mark won".
 */
export async function winLead(tx: Tx, companyId: string, actorId: string, leadId: string, quote: Pick<Quote, 'id' | 'total' | 'capacityKw'> | null) {
  const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId }, include: { stage: true } });
  const won = await tx.leadStage.findFirst({ where: { kind: 'WON' }, orderBy: { sortOrder: 'asc' } });
  if (!won) throw new BadRequestException('There is no "won" stage. Add one in Sales settings.');
  await tx.lead.update({
    where: { id: leadId },
    data: {
      stageId: won.id, closedAt: new Date(), nextFollowUpAt: null, lostReason: null, closurePending: false, lastActivityAt: new Date(),
      ...(quote && { estimatedValue: Math.round(quote.total.toNumber()), wonKw: quote.capacityKw }),
    },
  });
  if (lead.stageId !== won.id) {
    await tx.leadActivity.create({ data: { companyId, leadId, userId: actorId, type: 'STAGE', data: { from: lead.stage.name, to: won.name } } });
  }
  await handOver(tx, companyId, actorId, leadId, quote?.id ?? null);
}

/**
 * The handoff to Operations: when the plan includes it, a won order becomes a project made from the default workflow.
 * If the plan's project limit is reached the order still counts as won; project managers are told.
 */
export async function handOver(tx: Tx, companyId: string, actorId: string, leadId: string, quoteId: string | null) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, include: { plan: true } });
  // A won order makes the lead a customer: give it a customer code once.
  const won = await tx.lead.findUniqueOrThrow({ where: { id: leadId }, select: { customerCode: true } });
  if (!won.customerCode) await tx.lead.update({ where: { id: leadId }, data: { customerCode: await nextCode(tx, companyId, 'customer', company.timezone) } });
  if (!company.plan.modules.includes('operations')) return;
  if (await tx.project.findUnique({ where: { leadId } })) return;
  const lead = await tx.lead.findUniqueOrThrow({ where: { id: leadId } });
  const closure = (lead.closureInfo ?? {}) as ClosureInfoDto;
  const items = { items: { include: { product: { select: { systemType: true } } } } } as const;
  const quote = quoteId
    ? await tx.quote.findUnique({ where: { id: quoteId }, include: items })
    : await tx.quote.findFirst({ where: { leadId, status: 'ACCEPTED' }, orderBy: { decidedAt: 'desc' }, include: items });
  const managers = await usersWithPermission(tx, 'projects.manage');
  try {
    const p = await createProject(tx, { companyId, actorId, tz: company.timezone }, {
      leadId, quoteId: quote?.id ?? null, name: lead.name, phone: lead.phone, email: lead.email, address: lead.address, city: lead.city, pincode: lead.pincode, regionId: lead.regionId,
      siteLat: lead.siteLat, siteLng: lead.siteLng, locationLink: lead.locationLink, state: lead.state, district: lead.district, roofType: lead.roofType, consumerNumber: lead.consumerNumber, segment: lead.segment, capacityKw: quote?.capacityKw?.toNumber() ?? lead.wonKw?.toNumber() ?? null,
      systemType: quote?.items.find((i) => i.product?.systemType)?.product?.systemType ?? null,
      value: quote?.total.toNumber() ?? lead.estimatedValue ?? 0,
      closure,
    });
    await notify(tx, companyId, actorId, managers, { kind: 'project_new', title: `Order won: project ${p.code} created`, body: `${lead.name}${lead.city ? `, ${lead.city}` : ''}. Give it a project manager.`, link: `/ops/projects/${p.id}` });
  } catch (e) {
    if (!(e instanceof ForbiddenException)) throw e;
    await notify(tx, companyId, null, managers, { kind: 'project_new', title: `No project made for ${lead.code} ${lead.name}`, body: e.message, link: `/sales/leads/${leadId}` });
  }
}

@RequireModule('sales')
@Controller('sales')
export class OrdersController {
  constructor(private prisma: PrismaService) {}

  @Get('closure-settings')
  settings(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, (tx) =>
      tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { closureApproval: true, closureDocs: true, optionalDocs: true, docFiles: true } }),
    );
  }

  /** companies is read-only for the app role, so this write uses the owner connection, scoped to the caller's company. */
  @Patch('closure-settings')
  @RequirePermissions('sales.settings')
  async updateSettings(@Auth() auth: AuthContext, @Body() dto: ClosureSettingsDto) {
    const closureDocs = dto.closureDocs && [...new Set(dto.closureDocs.map((d) => d.trim()).filter(Boolean))];
    let names = closureDocs;
    if (!names && dto.docFiles) names = (await this.prisma.admin.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { closureDocs: true } })).closureDocs;
    return this.prisma.admin.company.update({
      where: { id: auth.companyId },
      data: {
        closureApproval: dto.closureApproval,
        closureDocs,
        optionalDocs: dto.optionalDocs && [...new Set(dto.optionalDocs.map((d) => d.trim()).filter(Boolean))],
        docFiles: cleanDocFiles(dto.docFiles, names ?? []),
      },
      select: { closureApproval: true, closureDocs: true, optionalDocs: true, docFiles: true },
    });
  }

  /**
   * The customer has agreed: close the order. With approval switched on this sends the documents to an approver
   * and the lead becomes "won" only when they say yes; otherwise it is won at once.
   */
  @Post('leads/:id/close-order')
  @RequirePermissions('leads.edit')
  close(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseOrderDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const lead = await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id }] }, include: { stage: true } });
      if (!lead) throw new NotFoundException('Lead not found');
      if (lead.stage.kind === 'WON') throw new BadRequestException('This order is already closed');
      if (lead.closurePending) throw new BadRequestException('This order is already waiting for approval');
      const company = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, select: { closureApproval: true, closureDocs: true, optionalDocs: true, docFiles: true } });

      for (const d of dto.documents) {
        if (!ownsKey(auth.companyId, d.key) || !d.key.includes('/closure/')) throw new BadRequestException(`Unknown file for "${d.name}"`);
      }
      // Papers attached here are kept on the lead's checklist too; papers already on the checklist go with the order.
      for (const d of dto.documents) {
        const name = d.name.trim();
        const part = d.part ?? 1;
        await tx.leadDocument.upsert({
          where: { leadId_name_part: { leadId: id, name, part } },
          create: { companyId: auth.companyId, leadId: id, name, part, key: d.key, uploadedById: auth.id },
          update: { key: d.key, uploadedById: auth.id, createdAt: new Date() },
        });
      }
      const onFile = await tx.leadDocument.findMany({ where: { leadId: id }, orderBy: [{ createdAt: 'asc' }, { part: 'asc' }] });
      const missing = missingDocs(checklistOf(company), onFile);
      if (missing.length) throw new BadRequestException(`Upload first: ${missing.join(', ')}`);

      let quote: Quote | null = null;
      if (dto.quoteId) {
        quote = await tx.quote.findFirst({ where: { id: dto.quoteId, leadId: id } });
        if (!quote) throw new BadRequestException('That quote is not on this lead');
        if (quote.status === 'DECLINED' || quote.status === 'REJECTED' || quote.status === 'PENDING_APPROVAL') {
          throw new BadRequestException(`Quote ${quote.number} is ${quote.status.toLowerCase().replace('_', ' ')} and cannot be the order`);
        }
        if (quote.approvalRequired && !['APPROVED', 'SENT', 'ACCEPTED'].includes(quote.status)) {
          throw new BadRequestException(`Quote ${quote.number} needs approval first`);
        }
        if (quote.status !== 'ACCEPTED') {
          quote = await tx.quote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED', decidedAt: new Date() } });
        }
      }
      const value = quote ? quote.total.toNumber() : lead.estimatedValue ?? 0;
      const docs = onFile.map((d) => ({ name: docLabel(d), key: d.key }));
      if (dto.closure) {
        const c = dto.closure;
        await tx.lead.update({
          where: { id },
          data: {
            closureInfo: {
              ksebPhone: c.ksebPhone?.trim() || null, aadhaarNumber: c.aadhaarNumber || null,
              ownershipChange: c.ownershipChange ?? null, nameChange: c.nameChange ?? null, loadChange: c.loadChange ?? null,
            },
          },
        });
      }

      if (!company.closureApproval) {
        await winLead(tx, auth.companyId, auth.id, id, quote);
        await this.log(tx, auth, id, `Order closed${quote ? ` on ${quote.number}` : ''}: ${inr(value)}`, { quoteId: quote?.id, documents: docs, event: 'order_closed' });
        return { pending: false };
      }

      const req = await tx.approvalRequest.create({
        data: {
          companyId: auth.companyId, type: 'ORDER_CLOSURE', leadId: id, quoteId: quote?.id ?? null, requestedById: auth.id, note: dto.note?.trim() || null,
          data: { documents: docs, value, kw: quote?.capacityKw?.toNumber() ?? null, quoteNumber: quote?.number ?? null },
        },
      });
      await tx.lead.update({ where: { id }, data: { closurePending: true, lastActivityAt: new Date() } });
      await this.log(tx, auth, id, `Order closure sent for approval${quote ? ` (${quote.number}, ${inr(value)})` : ''}`, { quoteId: quote?.id, documents: docs, event: 'closure_requested', approvalId: req.id });
      await notify(tx, auth.companyId, auth.id, await usersWithPermission(tx, 'orders.approve'), {
        kind: 'approval_requested', title: `Order closure to approve: ${lead.code} ${lead.name}`, body: `${inr(value)} · from ${auth.name}`, link: '/sales/approvals',
      });
      return plain({ pending: true, approvalId: req.id });
    });
  }

  private log(tx: Tx, auth: AuthContext, leadId: string, remark: string, data: object) {
    return tx.leadActivity.create({ data: { companyId: auth.companyId, leadId, userId: auth.id, type: 'QUOTE', remark, data } });
  }
}
