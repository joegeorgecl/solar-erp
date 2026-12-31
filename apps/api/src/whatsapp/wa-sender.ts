import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { graph, unseal } from './wa';

/**
 * Delivers queued outgoing WhatsApp messages through Meta, for every company.
 * Runs every few seconds and when kicked right after a message is queued. Uses the owner connection
 * because it works across companies; each message carries its own company's account.
 */
@Injectable()
export class WaSender implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private again = false;
  private log = new Logger('WhatsApp');

  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    // A restart in the middle of sending: try those again.
    await this.prisma.admin.waMessage.updateMany({ where: { status: 'sending' }, data: { status: 'queued' } });
    this.timer = setInterval(() => this.kick(), 15_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Send what is queued now (call after the transaction that queued it has committed). */
  kick() {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    this.run()
      .catch((e) => this.log.error(e?.message ?? e))
      .finally(() => {
        this.busy = false;
        if (this.again) { this.again = false; this.kick(); }
      });
  }

  private async run() {
    const db = this.prisma.admin;
    for (let round = 0; round < 10; round++) {
      const batch = await db.waMessage.findMany({ where: { status: 'queued' }, orderBy: { createdAt: 'asc' }, take: 20, include: { conversation: { select: { phone: true } } } });
      if (!batch.length) return;
      for (const m of batch) {
        const claimed = await db.waMessage.updateMany({ where: { id: m.id, status: 'queued' }, data: { status: 'sending' } });
        if (!claimed.count) continue;
        const account = await db.waAccount.findUnique({ where: { companyId: m.companyId } });
        const token = unseal(account?.accessToken);
        const fail = (error: string) => db.waMessage.update({ where: { id: m.id }, data: { status: 'failed', error: error.slice(0, 500) } });
        if (!account?.live || !account.phoneNumberId || !token) { await fail('WhatsApp is not connected'); continue; }
        if (Date.now() - m.createdAt.getTime() > 24 * 3600_000) { await fail('Not sent within a day; send it again if it is still needed'); continue; }
        try {
          const p = (m.params ?? {}) as { language?: string; values?: Record<string, string> };
          const values = Object.entries(p.values ?? {});
          const payload = m.kind === 'template'
            ? {
                messaging_product: 'whatsapp', to: m.conversation.phone, type: 'template',
                template: {
                  name: m.templateName, language: { code: p.language ?? 'en' },
                  ...(values.length && { components: [{ type: 'body', parameters: values.map(([k, v]) => ({ type: 'text', parameter_name: k, text: v })) }] }),
                },
              }
            : { messaging_product: 'whatsapp', to: m.conversation.phone, type: 'text', text: { body: m.body, preview_url: true } };
          const res = await graph<{ messages?: { id: string }[] }>(token, 'POST', `${account.phoneNumberId}/messages`, payload);
          await db.waMessage.update({ where: { id: m.id }, data: { status: 'sent', metaId: res.messages?.[0]?.id ?? null, error: null } });
        } catch (e: any) {
          await fail(e?.message ?? 'Sending failed');
          await db.waAccount.update({ where: { id: account.id }, data: { lastError: String(e?.message ?? e).slice(0, 500) } });
        }
      }
    }
  }
}
