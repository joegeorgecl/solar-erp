import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Auth, AuthContext, RequireModule, RequirePermissions } from '../common/auth';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { nextCode } from '../common/numbering';
import { autoAssignLead } from '../sales/leads.controller';
import { leadScope } from '../sales/scope';
import { addOutgoing, conversationFor, DEFAULT_TEMPLATES, ensureWaDefaults, graph, receive, seal, templateValues, unseal, WA_EVENTS, waPhone, WINDOW_MS } from './wa';
import { WaSender } from './wa-sender';

class StartDto {
  @IsString() @Matches(/^\+?[\d\s-]{10,20}$/, { message: 'Enter the phone number with country code, or a 10-digit Indian number' }) phone!: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsUUID() leadId?: string;
}

class SendDto {
  @ValidateIf((o) => !o.templateId) @IsString() @MinLength(1) @MaxLength(4096) text?: string;
  @IsOptional() @IsUUID() templateId?: string;
  @IsOptional() @IsObject() values?: Record<string, string>;
}

class ConvPatchDto {
  @IsOptional() @IsUUID() assignedToId?: string | null;
  @IsOptional() @IsUUID() leadId?: string | null;
  @IsOptional() @IsBoolean() closed?: boolean;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
}

class TemplateDto {
  @IsString() @Matches(/^[a-z0-9_]{1,512}$/, { message: 'Use only small letters, numbers and _ in the name (Meta’s rule), e.g. visit_booked' }) name!: string;
  @IsOptional() @IsString() @Matches(/^[a-z]{2,3}(_[A-Z]{2})?$/, { message: 'Language like en, ml or en_US' }) language?: string;
  @IsOptional() @IsIn(['UTILITY', 'MARKETING']) category?: string;
  @IsString() @MinLength(1) @MaxLength(1024) body!: string;
}

class SettingsDto {
  @IsOptional() @IsString() @Matches(/^\d{5,25}$/, { message: 'The phone number ID is the long number Meta shows, digits only' }) phoneNumberId?: string;
  @IsOptional() @IsString() @Matches(/^\d{5,25}$/, { message: 'The WhatsApp Business Account ID is digits only' }) wabaId?: string;
  @IsOptional() @IsString() @MinLength(20) @MaxLength(1000) accessToken?: string;
  @IsOptional() @IsString() @MinLength(10) @MaxLength(200) appSecret?: string;
  @IsOptional() @IsBoolean() autoCreateLeads?: boolean;
}

class AutomationDto {
  @IsOptional() @IsUUID() templateId?: string | null;
  @IsBoolean() enabled!: boolean;
}

class SimulateDto {
  @IsString() @Matches(/^\+?[\d\s-]{10,20}$/, { message: 'Enter a phone number' }) phone!: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsString() @MinLength(1) @MaxLength(4096) text!: string;
}

const convInclude = {
  lead: { select: { id: true, code: true, name: true, phone: true, stage: { select: { name: true, color: true } } } },
  assignedTo: { select: { id: true, name: true } },
} satisfies Prisma.WaConversationInclude;

/** The WhatsApp inbox, templates and connection. People see the chats given to them (or to their leads); whatsapp.view_all sees every chat. */
@Controller('whatsapp')
@RequireModule('whatsapp')
export class WhatsappController {
  constructor(private prisma: PrismaService, private sender: WaSender) {}

  private visible(auth: AuthContext): Prisma.WaConversationWhereInput {
    if (auth.permissions.has('whatsapp.view_all')) return {};
    return { OR: [{ assignedToId: auth.id }, { lead: { assignedToId: auth.id } }] };
  }

  private async find(tx: Tx, auth: AuthContext, id: string) {
    const c = await tx.waConversation.findFirst({ where: { AND: [this.visible(auth), { id }] }, include: convInclude });
    if (!c) throw new NotFoundException('Chat not found');
    return c;
  }

  // ── Inbox ──

  @Get('conversations')
  list(@Auth() auth: AuthContext, @Query('filter') filter?: string, @Query('q') q?: string, @Query('leadId') leadId?: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const account = await ensureWaDefaults(tx, auth.companyId);
      const text = q?.trim();
      const where: Prisma.WaConversationWhereInput = {
        AND: [
          this.visible(auth),
          filter === 'mine' ? { assignedToId: auth.id } : {},
          filter === 'unread' ? { unread: { gt: 0 } } : {},
          filter === 'unassigned' ? { assignedToId: null } : {},
          filter === 'closed' ? { closed: true } : filter === 'all' ? {} : { closed: false },
          leadId && /^[0-9a-f-]{36}$/i.test(leadId) ? { leadId } : {},
          text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { phone: { contains: text.replace(/\D/g, '') || text } }, { lead: { code: { contains: text, mode: 'insensitive' } } }] } : {},
        ],
      };
      const [items, unread] = await Promise.all([
        tx.waConversation.findMany({ where, include: convInclude, orderBy: { lastMessageAt: 'desc' }, take: 200 }),
        tx.waConversation.count({ where: { AND: [this.visible(auth), { unread: { gt: 0 } }] } }),
      ]);
      return { items, unread, live: account.live, displayPhone: account.displayPhone, canViewAll: auth.permissions.has('whatsapp.view_all') };
    });
  }

  @Get('unread')
  unread(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => ({ unread: await tx.waConversation.count({ where: { AND: [this.visible(auth), { unread: { gt: 0 } }] } }) }));
  }

  @Get('conversations/:id')
  one(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.find(tx, auth, id);
      const messages = (await tx.waMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'desc' }, take: 300, include: { sentBy: { select: { name: true } } } })).reverse();
      if (c.unread) await tx.waConversation.update({ where: { id }, data: { unread: 0 } });
      const open = !!c.lastInboundAt && Date.now() - c.lastInboundAt.getTime() < WINDOW_MS;
      return { ...c, unread: 0, messages, windowOpen: open, windowEndsAt: c.lastInboundAt ? new Date(c.lastInboundAt.getTime() + WINDOW_MS) : null };
    });
  }

  /** Start (or open) a chat with a number, e.g. from a lead. The first message has to be a template. */
  @Post('conversations')
  start(@Auth() auth: AuthContext, @Body() dto: StartDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (waPhone(dto.phone).length < 11) throw new BadRequestException('Enter the phone number with country code, or a 10-digit Indian number');
      if (dto.leadId && !(await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id: dto.leadId }] }, select: { id: true } }))) throw new NotFoundException('Lead not found');
      const c = await conversationFor(tx, auth.companyId, { phone: dto.phone, name: dto.name, leadId: dto.leadId });
      // Someone who only sees their own chats takes an unowned chat they start.
      if (!c.assignedToId && !auth.permissions.has('whatsapp.view_all')) await tx.waConversation.update({ where: { id: c.id }, data: { assignedToId: auth.id } });
      return this.find(tx, auth, c.id);
    });
  }

  @Post('conversations/:id/messages')
  async send(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendDto) {
    const msg = await this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.find(tx, auth, id);
      if (dto.templateId) {
        const t = await tx.waTemplate.findUnique({ where: { id: dto.templateId } });
        if (!t) throw new NotFoundException('Template not found');
        const values = Object.fromEntries(Object.entries(dto.values ?? {}).map(([k, v]) => [k, String(v ?? '').slice(0, 300)]));
        const missing = templateValues(t.body).filter((k) => !values[k]?.trim());
        if (missing.length) throw new BadRequestException(`Fill in: ${missing.join(', ')}`);
        return addOutgoing(tx, auth.companyId, c, { template: t, values, sentById: auth.id });
      }
      const open = !!c.lastInboundAt && Date.now() - c.lastInboundAt.getTime() < WINDOW_MS;
      if (!open) throw new BadRequestException('The customer has not written in the last 24 hours, so WhatsApp only allows a template. Pick one under "Send template".');
      return addOutgoing(tx, auth.companyId, c, { text: dto.text, sentById: auth.id });
    });
    if (msg.status === 'queued') this.sender.kick();
    return msg;
  }

  @Patch('conversations/:id')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConvPatchDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.find(tx, auth, id);
      if (dto.assignedToId !== undefined && dto.assignedToId !== c.assignedToId) {
        if (!auth.permissions.has('whatsapp.view_all')) throw new ForbiddenException('Only people who see every chat can hand chats out');
        if (dto.assignedToId && !(await tx.user.findFirst({ where: { id: dto.assignedToId, status: 'ACTIVE' } }))) throw new BadRequestException('Unknown user');
      }
      if (dto.leadId && !(await tx.lead.findFirst({ where: { AND: [await leadScope(tx, auth), { id: dto.leadId }] }, select: { id: true } }))) throw new NotFoundException('Lead not found');
      await tx.waConversation.update({
        where: { id },
        data: {
          ...(dto.assignedToId !== undefined && { assignedToId: dto.assignedToId }),
          ...(dto.leadId !== undefined && { leadId: dto.leadId }),
          ...(dto.closed !== undefined && { closed: dto.closed }),
          ...(dto.name !== undefined && { name: dto.name.trim() || null }),
        },
      });
      return this.find(tx, auth, id);
    });
  }

  /** Make a lead from a chat that has none. */
  @Post('conversations/:id/lead')
  @RequirePermissions('leads.create')
  makeLead(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const c = await this.find(tx, auth, id);
      if (c.leadId) throw new BadRequestException('This chat already has a lead');
      const lead = await this.newLead(tx, auth, c.phone, c.name);
      await tx.waConversation.update({ where: { id }, data: { leadId: lead.id, assignedToId: c.assignedToId ?? lead.assignedToId } });
      return this.find(tx, auth, id);
    });
  }

  private async newLead(tx: Tx, auth: AuthContext, phone: string, name: string | null) {
    const c = await tx.company.findUniqueOrThrow({ where: { id: auth.companyId }, include: { plan: true } });
    if ((await tx.lead.count()) >= c.plan.maxLeads) throw new ForbiddenException(`Your ${c.plan.name} plan allows ${c.plan.maxLeads.toLocaleString('en-IN')} leads. Upgrade your plan to add more.`);
    const stage = (await tx.leadStage.findFirst({ where: { isDefault: true } })) ?? (await tx.leadStage.findFirst({ orderBy: { sortOrder: 'asc' } }));
    if (!stage) throw new BadRequestException('No lead stages set up. Add one under Sales settings.');
    const source = await tx.leadSource.upsert({ where: { companyId_name: { companyId: auth.companyId, name: 'WhatsApp' } }, create: { companyId: auth.companyId, name: 'WhatsApp' }, update: {} });
    const assignedToId = (await autoAssignLead(tx, source.id, null)) ?? (auth.permissions.has('leads.assign') ? null : auth.id);
    const lead = await tx.lead.create({
      data: { companyId: auth.companyId, code: await nextCode(tx, auth.companyId, 'lead', auth.timezone), name: name?.trim() || `WhatsApp +${phone}`, phone: '+' + phone, stageId: stage.id, sourceId: source.id, assignedToId, createdById: auth.id, lastActivityAt: new Date() },
    });
    await tx.leadActivity.create({ data: { companyId: auth.companyId, leadId: lead.id, userId: auth.id, type: 'CREATED', remark: 'Created from a WhatsApp chat' } });
    return lead;
  }

  /** Test mode only: pretend a customer wrote in, to try the inbox and automatic leads before connecting. */
  @Post('simulate')
  @RequirePermissions('whatsapp.settings')
  simulate(@Auth() auth: AuthContext, @Body() dto: SimulateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const account = await ensureWaDefaults(tx, auth.companyId);
      if (account.live) throw new BadRequestException('WhatsApp is connected; real messages come in by themselves');
      const msg = await receive(tx, auth.companyId, auth.timezone, { phone: dto.phone, name: dto.name, kind: 'text', body: dto.text.trim() });
      return { conversationId: msg?.conversationId };
    });
  }

  // ── Templates ──

  @Get('templates')
  templates(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const account = await ensureWaDefaults(tx, auth.companyId);
      const items = await tx.waTemplate.findMany({ orderBy: { name: 'asc' }, include: { automations: { select: { event: true, enabled: true } } } });
      return { items: items.map((t) => ({ ...t, values: templateValues(t.body), metaId: undefined })), live: account.live, canManage: auth.permissions.has('whatsapp.settings') };
    });
  }

  @Post('templates')
  @RequirePermissions('whatsapp.settings')
  createTemplate(@Auth() auth: AuthContext, @Body() dto: TemplateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      this.checkBody(dto.body);
      const language = dto.language ?? 'en';
      if (await tx.waTemplate.findUnique({ where: { companyId_name_language: { companyId: auth.companyId, name: dto.name, language } } })) throw new BadRequestException('A template with this name and language exists');
      return tx.waTemplate.create({ data: { companyId: auth.companyId, name: dto.name, language, category: dto.category ?? 'UTILITY', body: dto.body.trim() } });
    });
  }

  /** Changing an approved template's text means Meta has to approve it again. */
  @Patch('templates/:id')
  @RequirePermissions('whatsapp.settings')
  updateTemplate(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.waTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Template not found');
      this.checkBody(dto.body);
      const language = dto.language ?? t.language;
      if (t.metaId && (dto.name !== t.name || language !== t.language)) throw new BadRequestException('This template is at Meta already; its name and language cannot change. Make a new template instead.');
      const clash = await tx.waTemplate.findUnique({ where: { companyId_name_language: { companyId: auth.companyId, name: dto.name, language } } });
      if (clash && clash.id !== id) throw new BadRequestException('A template with this name and language exists');
      const changed = dto.body.trim() !== t.body || (dto.category ?? t.category) !== t.category;
      return tx.waTemplate.update({ where: { id }, data: { name: dto.name, language, category: dto.category ?? t.category, body: dto.body.trim(), ...(changed && t.status !== 'draft' && { status: 'draft', reason: null }) } });
    });
  }

  @Delete('templates/:id')
  @RequirePermissions('whatsapp.settings')
  deleteTemplate(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.waTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Template not found');
      await tx.waTemplate.delete({ where: { id } });
      return { ok: true };
    });
  }

  private checkBody(body: string) {
    const b = body.trim();
    if (/^{{/.test(b) || /}}[.!?]?$/.test(b)) throw new BadRequestException('Meta does not allow a value like {{name}} at the very start or end. Add a word before or after it.');
    if (/{{\s*\d+\s*}}/.test(b)) throw new BadRequestException('Use names for values, like {{name}}, not numbers');
  }

  /** Send a template to Meta for approval (live only). */
  @Post('templates/:id/submit')
  @RequirePermissions('whatsapp.settings')
  async submit(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const { t, token, wabaId } = await this.prisma.tenant(auth.companyId, async (tx) => {
      const t = await tx.waTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Template not found');
      return { t, ...(await this.liveAccount(tx, auth.companyId)) };
    });
    const names = templateValues(t.body);
    const examples: Record<string, string> = { name: 'Ravi', purpose: 'site survey', date: '12 Jan 2027', time: '10:30 am', staff: 'Anil', company: 'Sunrise Solar', quote_number: 'QT-0012', amount: '₹2,45,000', capacity: '3 kW', project: 'PRJ-0004' };
    let res: { id: string; status: string };
    try {
      res = await graph(token, 'POST', `${wabaId}/message_templates`, {
        name: t.name, language: t.language, category: t.category, parameter_format: 'NAMED',
        components: [{ type: 'BODY', text: t.body, ...(names.length && { example: { body_text_named_params: names.map((n) => ({ param_name: n, example: examples[n] ?? 'example' })) } }) }],
      });
    } catch (e: any) {
      throw new BadRequestException(`Meta refused the template: ${e.message}`);
    }
    return this.prisma.tenant(auth.companyId, (tx) => tx.waTemplate.update({ where: { id }, data: { metaId: res.id, status: metaStatus(res.status), reason: null } }));
  }

  /** Fetch approval results from Meta (live only). */
  @Post('templates/sync')
  @RequirePermissions('whatsapp.settings')
  async sync(@Auth() auth: AuthContext) {
    const { token, wabaId } = await this.prisma.tenant(auth.companyId, (tx) => this.liveAccount(tx, auth.companyId));
    const found: { name: string; language: string; status: string; id: string; rejected_reason?: string; category?: string; components?: { type: string; text?: string }[] }[] = [];
    let next: string | null = `${wabaId}/message_templates?fields=name,language,status,id,rejected_reason,category,components&limit=100`;
    try {
      while (next && found.length < 1000) {
        const page: any = await graph(token, 'GET', next);
        found.push(...(page.data ?? []));
        next = page.paging?.next ? page.paging.next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '') : null;
      }
    } catch (e: any) {
      throw new BadRequestException(`Could not read templates from Meta: ${e.message}`);
    }
    return this.prisma.tenant(auth.companyId, async (tx) => {
      let updated = 0, added = 0;
      for (const f of found) {
        const status = metaStatus(f.status);
        const reason = f.rejected_reason && f.rejected_reason !== 'NONE' ? f.rejected_reason : null;
        const mine = await tx.waTemplate.findUnique({ where: { companyId_name_language: { companyId: auth.companyId, name: f.name, language: f.language } } });
        if (mine) { await tx.waTemplate.update({ where: { id: mine.id }, data: { status, reason, metaId: f.id } }); updated++; continue; }
        // Templates made in Meta's own screens come in too, so they can be used here.
        const body = f.components?.find((c) => c.type === 'BODY')?.text;
        if (body) { await tx.waTemplate.create({ data: { companyId: auth.companyId, name: f.name, language: f.language, category: f.category === 'MARKETING' ? 'MARKETING' : 'UTILITY', body, status, reason, metaId: f.id } }); added++; }
      }
      return { updated, added };
    });
  }

  private async liveAccount(tx: Tx, companyId: string) {
    const a = await tx.waAccount.findUnique({ where: { companyId } });
    const token = unseal(a?.accessToken);
    if (!a?.live || !token) throw new BadRequestException('Connect your WhatsApp Business number first (WhatsApp settings)');
    if (!a.wabaId) throw new BadRequestException('Add the WhatsApp Business Account ID in WhatsApp settings to manage templates');
    return { token, wabaId: a.wabaId };
  }

  // ── Settings ──

  @Get('settings')
  @RequirePermissions('whatsapp.settings')
  settings(@Auth() auth: AuthContext, @Req() req: any) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const a = await ensureWaDefaults(tx, auth.companyId);
      const automations = await tx.waAutomation.findMany({ include: { template: { select: { id: true, name: true, status: true } } } });
      const templates = await tx.waTemplate.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, language: true, status: true, body: true } });
      const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https').split(',')[0];
      const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
      return {
        account: {
          live: a.live, phoneNumberId: a.phoneNumberId, wabaId: a.wabaId, displayPhone: a.displayPhone, verifiedName: a.verifiedName,
          hasToken: !!a.accessToken, hasSecret: !!a.appSecret, autoCreateLeads: a.autoCreateLeads, lastError: a.lastError, lastWebhookAt: a.lastWebhookAt,
          verifyToken: a.verifyToken, webhookUrl: `${proto}://${host}/api/whatsapp/webhook`,
        },
        events: WA_EVENTS.map((e) => {
          const a = automations.find((x) => x.event === e.key);
          return { ...e, enabled: !!a?.enabled, template: a?.template ?? null, suggested: DEFAULT_TEMPLATES.find((d) => d.event === e.key)?.name };
        }),
        templates: templates.map((t) => ({ ...t, values: templateValues(t.body) })),
      };
    });
  }

  @Put('settings')
  @RequirePermissions('whatsapp.settings')
  save(@Auth() auth: AuthContext, @Body() dto: SettingsDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const a = await ensureWaDefaults(tx, auth.companyId);
      if (dto.phoneNumberId && dto.phoneNumberId !== a.phoneNumberId) {
        const taken = await this.prisma.admin.waAccount.findFirst({ where: { phoneNumberId: dto.phoneNumberId, NOT: { companyId: auth.companyId } }, select: { id: true } });
        if (taken) throw new BadRequestException('This WhatsApp number is connected to another account');
      }
      const numberChanged = (dto.phoneNumberId !== undefined && dto.phoneNumberId !== a.phoneNumberId) || dto.accessToken !== undefined;
      await tx.waAccount.update({
        where: { id: a.id },
        data: {
          ...(dto.phoneNumberId !== undefined && { phoneNumberId: dto.phoneNumberId || null }),
          ...(dto.wabaId !== undefined && { wabaId: dto.wabaId || null }),
          ...(dto.accessToken !== undefined && { accessToken: seal(dto.accessToken.trim()) }),
          ...(dto.appSecret !== undefined && { appSecret: seal(dto.appSecret.trim()) }),
          ...(dto.autoCreateLeads !== undefined && { autoCreateLeads: dto.autoCreateLeads }),
          // A new number or token has to be checked again before going live.
          ...(numberChanged && { live: false }),
        },
      });
      return { ok: true };
    });
  }

  /** Check the number and token with Meta, then go live. */
  @Post('settings/connect')
  @RequirePermissions('whatsapp.settings')
  async connect(@Auth() auth: AuthContext) {
    const a = await this.prisma.tenant(auth.companyId, (tx) => ensureWaDefaults(tx, auth.companyId));
    const token = unseal(a.accessToken);
    if (!a.phoneNumberId || !token) throw new BadRequestException('Enter the phone number ID and the access token first');
    let info: { display_phone_number?: string; verified_name?: string };
    try {
      info = await graph(token, 'GET', `${a.phoneNumberId}?fields=display_phone_number,verified_name`);
    } catch (e: any) {
      await this.prisma.tenant(auth.companyId, (tx) => tx.waAccount.update({ where: { id: a.id }, data: { lastError: String(e.message).slice(0, 500) } }));
      throw new BadRequestException(`Meta did not accept these details: ${e.message}`);
    }
    return this.prisma.tenant(auth.companyId, async (tx) => {
      await tx.waAccount.update({ where: { id: a.id }, data: { live: true, displayPhone: info.display_phone_number ?? null, verifiedName: info.verified_name ?? null, lastError: null } });
      return { ok: true, displayPhone: info.display_phone_number, verifiedName: info.verified_name };
    });
  }

  /** Back to test mode. Details are kept. */
  @Post('settings/disconnect')
  @RequirePermissions('whatsapp.settings')
  disconnect(@Auth() auth: AuthContext) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      const a = await ensureWaDefaults(tx, auth.companyId);
      await tx.waAccount.update({ where: { id: a.id }, data: { live: false } });
      await tx.waMessage.updateMany({ where: { status: 'queued' }, data: { status: 'failed', error: 'WhatsApp was disconnected' } });
      return { ok: true };
    });
  }

  @Put('automations/:event')
  @RequirePermissions('whatsapp.settings')
  automation(@Auth() auth: AuthContext, @Param('event') event: string, @Body() dto: AutomationDto) {
    return this.prisma.tenant(auth.companyId, async (tx) => {
      if (!WA_EVENTS.some((e) => e.key === event)) throw new NotFoundException('Unknown event');
      if (dto.templateId && !(await tx.waTemplate.findUnique({ where: { id: dto.templateId } }))) throw new NotFoundException('Template not found');
      const existing = await tx.waAutomation.findUnique({ where: { companyId_event: { companyId: auth.companyId, event } } });
      const templateId = dto.templateId !== undefined ? dto.templateId : existing?.templateId ?? null;
      if (dto.enabled && !templateId) throw new BadRequestException('Pick a template first');
      return tx.waAutomation.upsert({
        where: { companyId_event: { companyId: auth.companyId, event } },
        create: { companyId: auth.companyId, event, templateId, enabled: dto.enabled },
        update: { templateId, enabled: dto.enabled },
      });
    });
  }
}

const metaStatus = (s: string) => ({ APPROVED: 'approved', REJECTED: 'rejected', PENDING: 'pending', IN_APPEAL: 'pending', PAUSED: 'rejected', DISABLED: 'rejected' })[s?.toUpperCase()] ?? 'pending';
