import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Public } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';
import { describe, receive, unseal } from './wa';

/** Order of delivery updates; a late "sent" must not undo "read". */
const RANK: Record<string, number> = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };

/**
 * The address Meta calls (one for every company): https://<your site>/api/whatsapp/webhook
 * Each event names the phone number it is for; that picks the company.
 */
@Controller('whatsapp/webhook')
@Public()
export class WhatsappWebhookController {
  private log = new Logger('WhatsApp webhook');
  constructor(private prisma: PrismaService) {}

  /** Meta checks the address once when it is set up, with the verify token shown in WhatsApp settings. */
  @Get()
  async verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') verifyToken: string, @Query('hub.challenge') challenge: string, @Res() res: any) {
    if (mode !== 'subscribe' || !verifyToken || !challenge) throw new ForbiddenException();
    const a = await this.prisma.admin.waAccount.findFirst({ where: { verifyToken }, select: { id: true } });
    if (!a) throw new ForbiddenException();
    res.type('text/plain').send(String(challenge));
  }

  /** Always answers 200 quickly, or Meta keeps retrying. */
  @Post()
  @HttpCode(200)
  async receive(@Req() req: any, @Body() body: any, @Headers('x-hub-signature-256') signature?: string) {
    if (body?.object !== 'whatsapp_business_account') return { ok: true };
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== 'messages') continue;
        try {
          await this.handle(change.value ?? {}, req.rawBody as Buffer | undefined, signature);
        } catch (e: any) {
          this.log.error(e?.message ?? e);
        }
      }
    }
    return { ok: true };
  }

  private async handle(value: any, raw: Buffer | undefined, signature?: string) {
    const phoneNumberId = String(value.metadata?.phone_number_id ?? '');
    if (!phoneNumberId) return;
    const account = await this.prisma.admin.waAccount.findUnique({ where: { phoneNumberId }, include: { company: { select: { timezone: true, status: true } } } });
    if (!account || account.company.status !== 'ACTIVE') return;
    // With an app secret saved, only signed calls from Meta count.
    const secret = unseal(account.appSecret);
    if (secret) {
      const expected = 'sha256=' + createHmac('sha256', secret).update(raw ?? Buffer.alloc(0)).digest('hex');
      const ok = !!signature && signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
      if (!ok) { this.log.warn(`Unsigned or wrongly signed webhook for number ${phoneNumberId}`); return; }
    }
    const names = new Map<string, string>((value.contacts ?? []).map((c: any) => [String(c.wa_id), String(c.profile?.name ?? '')]));
    await this.prisma.tenant(account.companyId, async (tx) => {
      for (const m of value.messages ?? []) {
        const { kind, body } = describe(m);
        // Meta's time is to the second; use the arrival time unless the call came in late (a retry).
        const sent = m.timestamp ? new Date(Number(m.timestamp) * 1000) : null;
        const at = sent && Date.now() - sent.getTime() > 60_000 ? sent : new Date();
        await receive(tx, account.companyId, account.company.timezone, { phone: String(m.from), name: names.get(String(m.from)) || null, kind, body: body.slice(0, 4096), metaId: String(m.id), at });
      }
      for (const s of value.statuses ?? []) {
        const msg = await tx.waMessage.findFirst({ where: { metaId: String(s.id) } });
        if (!msg) continue;
        const status = String(s.status);
        if (status === 'failed') {
          const err = s.errors?.[0];
          await tx.waMessage.update({ where: { id: msg.id }, data: { status: 'failed', error: String(err?.error_data?.details ?? err?.message ?? err?.title ?? 'Not delivered').slice(0, 500) } });
        } else if (status in RANK && RANK[status] > (RANK[msg.status] ?? -1)) {
          await tx.waMessage.update({ where: { id: msg.id }, data: { status } });
        }
      }
      await tx.waAccount.update({ where: { id: account.id }, data: { lastWebhookAt: new Date() } });
    });
  }
}
