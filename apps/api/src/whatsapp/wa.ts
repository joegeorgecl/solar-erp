// WhatsApp module: shared pieces used by the inbox, the Meta webhook, the background sender and the
// automatic messages hooked into visits, quotes and payments.
//
// A company works in test mode until it connects its own WhatsApp Business number (Meta Cloud API):
// messages are kept in the inbox with the status "test" and nothing leaves the server.
// Once connected (live), outgoing messages are queued and the sender delivers them through Meta.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { nextCode } from '../common/numbering';
import { notify, usersWithPermission } from '../common/notify';
import { Tx } from '../prisma/prisma.service';
import { autoAssignLead } from '../sales/leads.controller';

export const GRAPH = 'https://graph.facebook.com/v22.0';

/** Free text may only be sent within this long after the customer last wrote (Meta's rule). */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Things that can send a template automatically, and the values each one fills in. */
export const WA_EVENTS = [
  { key: 'visit_scheduled', label: 'Site visit booked', values: ['name', 'purpose', 'date', 'time', 'staff', 'company'] },
  { key: 'visit_rescheduled', label: 'Site visit moved to a new time', values: ['name', 'purpose', 'date', 'time', 'staff', 'company'] },
  { key: 'quote_sent', label: 'Quote sent', values: ['name', 'quote_number', 'amount', 'capacity', 'company'] },
  { key: 'payment_confirmed', label: 'Customer payment confirmed', values: ['name', 'amount', 'project', 'company'] },
] as const;
export type WaEvent = (typeof WA_EVENTS)[number]['key'];

/** Templates every company starts with, one per event. Meta does not allow a value at the very start or end. */
export const DEFAULT_TEMPLATES: { event: WaEvent; name: string; body: string }[] = [
  { event: 'visit_scheduled', name: 'visit_booked', body: 'Hello {{name}}, your {{purpose}} with {{company}} is booked for {{date}} at {{time}}. {{staff}} will visit you. Reply to this message if you need to change the time.' },
  { event: 'visit_rescheduled', name: 'visit_moved', body: 'Hello {{name}}, your {{purpose}} with {{company}} has been moved to {{date}} at {{time}}. Reply here if this time does not suit you.' },
  { event: 'quote_sent', name: 'quote_sent', body: 'Hello {{name}}, we have sent you quotation {{quote_number}} for a {{capacity}} solar system, total {{amount}}. Reply here with any questions. Thank you, {{company}} team.' },
  { event: 'payment_confirmed', name: 'payment_received', body: 'Hello {{name}}, we have received your payment of {{amount}} for {{project}}. Thank you, {{company}} team.' },
];

// ── Phone numbers ──

/** Digits with the country code, as WhatsApp uses them. 10-digit numbers are taken as India (+91). */
export function waPhone(p: string) {
  let d = p.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return d;
}

/** The last 10 digits, to find a lead whatever way its phone was typed in. */
const tail10 = (p: string) => p.replace(/\D/g, '').slice(-10);

// ── Secrets at rest ──

const key = () => createHash('sha256').update(process.env.SECRET_KEY || process.env.JWT_SECRET || '').digest();

export function seal(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}

export function unseal(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const [v, iv, tag, enc] = sealed.split('.');
    if (v !== 'v1') return null;
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null; // the server key changed: the token must be entered again
  }
}

// ── Templates ──

/** The value names a template uses, in order: "Hi {{name}}" → ['name']. */
export function templateValues(body: string) {
  return [...new Set([...body.matchAll(/{{\s*([a-z0-9_]+)\s*}}/gi)].map((m) => m[1]))];
}

export function render(body: string, values: Record<string, string>) {
  return body.replace(/{{\s*([a-z0-9_]+)\s*}}/gi, (_, k: string) => values[k]?.trim() || '-');
}

/** Talk to Meta. Throws with Meta's own message when it refuses. */
export async function graph<T = any>(token: string, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${GRAPH}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json?.error;
    throw new Error(e?.error_user_msg || e?.message || `WhatsApp answered ${res.status}`);
  }
  return json as T;
}

/** Create the account row, the starting templates and their (switched off) automations. Safe to call again. */
export async function ensureWaDefaults(tx: Tx, companyId: string) {
  let account = await tx.waAccount.findUnique({ where: { companyId } });
  if (!account) account = await tx.waAccount.create({ data: { companyId, verifyToken: randomBytes(16).toString('hex') } });
  if (!(await tx.waAutomation.count())) {
    for (const t of DEFAULT_TEMPLATES) {
      const tpl = await tx.waTemplate.upsert({
        where: { companyId_name_language: { companyId, name: t.name, language: 'en' } },
        create: { companyId, name: t.name, body: t.body },
        update: {},
      });
      await tx.waAutomation.create({ data: { companyId, event: t.event, templateId: tpl.id } });
    }
  }
  return account;
}

// ── Conversations ──

type To = { phone: string; name?: string | null; leadId?: string | null };

/** The chat with this number, made if new. Links the lead (and its salesperson) when the chat has none yet. */
export async function conversationFor(tx: Tx, companyId: string, to: To) {
  const phone = waPhone(to.phone);
  const existing = await tx.waConversation.findUnique({ where: { companyId_phone: { companyId, phone } } });
  let leadId = to.leadId ?? null;
  if (!leadId && !existing?.leadId) leadId = (await tx.lead.findFirst({ where: { phone: { endsWith: tail10(phone) } }, orderBy: { createdAt: 'desc' }, select: { id: true } }))?.id ?? null;
  const lead = leadId ? await tx.lead.findUnique({ where: { id: leadId }, select: { id: true, name: true, assignedToId: true } }) : null;
  if (existing) {
    if (existing.leadId || !lead) return existing;
    return tx.waConversation.update({ where: { id: existing.id }, data: { leadId: lead.id, assignedToId: existing.assignedToId ?? lead.assignedToId, name: existing.name ?? lead.name } });
  }
  return tx.waConversation.create({ data: { companyId, phone, name: to.name?.trim() || lead?.name || null, leadId: lead?.id ?? null, assignedToId: lead?.assignedToId ?? null } });
}

/**
 * Put an outgoing message in a chat. Live: queued for the sender. Test mode: kept as "test", not sent.
 * The caller kicks the sender after its transaction commits.
 */
export async function addOutgoing(
  tx: Tx,
  companyId: string,
  conv: { id: string },
  m: { text?: string; template?: { name: string; language: string; body: string; status: string }; values?: Record<string, string>; auto?: string; sentById?: string | null },
) {
  const account = await tx.waAccount.findUnique({ where: { companyId }, select: { live: true } });
  const live = !!account?.live;
  let status = live ? 'queued' : 'test';
  let error: string | null = null;
  let body = m.text?.trim() ?? '';
  let params: Prisma.InputJsonValue | undefined;
  if (m.template) {
    const names = templateValues(m.template.body);
    const values = Object.fromEntries(names.map((n) => [n, (m.values?.[n] ?? '').trim() || '-']));
    body = render(m.template.body, values);
    params = { language: m.template.language, values };
    if (live && m.template.status !== 'approved') { status = 'failed'; error = 'Meta has not approved this template yet'; }
  }
  const msg = await tx.waMessage.create({
    data: { companyId, conversationId: conv.id, outgoing: true, kind: m.template ? 'template' : 'text', body, templateName: m.template?.name ?? null, params, status, error, auto: m.auto ?? null, sentById: m.sentById ?? null },
  });
  await tx.waConversation.update({ where: { id: conv.id }, data: { lastMessageAt: msg.createdAt, lastPreview: body.slice(0, 120), closed: false } });
  return msg;
}

/**
 * Send the template set for this event, if the company has the module and the automation is on.
 * Runs inside the caller's transaction; returns true when something was queued, so the caller can kick the sender.
 */
export async function waAuto(tx: Tx, companyId: string, event: WaEvent, to: To, values: Record<string, string>) {
  if (!to.phone?.replace(/\D/g, '')) return false;
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { name: true, plan: { select: { modules: true } } } });
  if (!company?.plan.modules.includes('whatsapp')) return false;
  const a = await tx.waAutomation.findUnique({ where: { companyId_event: { companyId, event } }, include: { template: true } });
  if (!a?.enabled || !a.template) return false;
  const conv = await conversationFor(tx, companyId, to);
  const msg = await addOutgoing(tx, companyId, conv, { template: a.template, values: { company: company.name, ...values }, auto: event });
  return msg.status === 'queued';
}

/** "12 Jan 2027" and "10:30 am" in the company's time zone. */
export function dateParts(tz: string, d: Date) {
  return {
    date: d.toLocaleDateString('en-IN', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }),
  };
}

export const rupees = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

// ── Incoming ──

export interface Incoming {
  phone: string;
  name?: string | null;
  kind: string;
  body: string;
  metaId?: string | null;
  at?: Date;
}

/** A new number writing in becomes a lead with the source "WhatsApp", handed out by the assignment rules. */
async function leadFromChat(tx: Tx, companyId: string, tz: string, phone: string, name: string | null) {
  const c = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { plan: { select: { maxLeads: true } } } });
  if ((await tx.lead.count()) >= c.plan.maxLeads) return null; // plan full: the chat still comes in, without a lead
  const stage = (await tx.leadStage.findFirst({ where: { isDefault: true } })) ?? (await tx.leadStage.findFirst({ orderBy: { sortOrder: 'asc' } }));
  if (!stage) return null;
  const source = await tx.leadSource.upsert({ where: { companyId_name: { companyId, name: 'WhatsApp' } }, create: { companyId, name: 'WhatsApp' }, update: {} });
  const assignedToId = await autoAssignLead(tx, source.id, null);
  const lead = await tx.lead.create({
    data: {
      companyId, code: await nextCode(tx, companyId, 'lead', tz), name: name?.trim() || `WhatsApp +${phone}`, phone: '+' + phone,
      stageId: stage.id, sourceId: source.id, assignedToId, lastActivityAt: new Date(), latestRemark: 'Wrote in on WhatsApp',
    },
  });
  await tx.leadActivity.create({ data: { companyId, leadId: lead.id, type: 'CREATED', remark: 'Created from a WhatsApp message' } });
  if (assignedToId) await notify(tx, companyId, null, [assignedToId], { kind: 'lead', title: `New WhatsApp lead: ${lead.name}`, body: lead.code, link: `/sales/leads/${lead.id}` });
  return lead;
}

/** Store a message a customer sent (from the webhook, or typed into the test simulator). */
export async function receive(tx: Tx, companyId: string, tz: string, m: Incoming) {
  if (m.metaId && (await tx.waMessage.findFirst({ where: { metaId: m.metaId }, select: { id: true } }))) return null; // Meta retries
  const phone = waPhone(m.phone);
  const account = await tx.waAccount.findUnique({ where: { companyId }, select: { autoCreateLeads: true } });
  let conv = await conversationFor(tx, companyId, { phone, name: m.name });
  if (!conv.leadId && account?.autoCreateLeads && !(await tx.waMessage.count({ where: { conversationId: conv.id } }))) {
    const lead = await leadFromChat(tx, companyId, tz, phone, m.name ?? null);
    if (lead) conv = await tx.waConversation.update({ where: { id: conv.id }, data: { leadId: lead.id, assignedToId: conv.assignedToId ?? lead.assignedToId } });
  }
  const at = m.at ?? new Date();
  const msg = await tx.waMessage.create({ data: { companyId, conversationId: conv.id, outgoing: false, kind: m.kind, body: m.body, status: 'received', metaId: m.metaId ?? null, createdAt: at } });
  await tx.waConversation.update({
    where: { id: conv.id },
    data: { lastMessageAt: at, lastInboundAt: at, lastPreview: m.body.slice(0, 120), unread: { increment: 1 }, closed: false, ...(m.name && !conv.name && { name: m.name }) },
  });
  if (conv.leadId) await tx.lead.update({ where: { id: conv.leadId }, data: { lastActivityAt: at } });
  // One note per unread run, not one per message.
  if (conv.unread === 0) {
    const to = conv.assignedToId ? [conv.assignedToId] : await usersWithPermission(tx, 'whatsapp.view_all');
    await notify(tx, companyId, null, to, { kind: 'whatsapp', title: `WhatsApp from ${conv.name ?? m.name ?? '+' + phone}`, body: m.body.slice(0, 200), link: `/whatsapp?c=${conv.id}` });
  }
  return msg;
}

/** What a webhook message says, as text for the inbox. Media is not downloaded; its caption is kept. */
export function describe(m: any): { kind: string; body: string } {
  switch (m?.type) {
    case 'text': return { kind: 'text', body: String(m.text?.body ?? '') };
    case 'button': return { kind: 'text', body: String(m.button?.text ?? '') };
    case 'interactive': return { kind: 'text', body: String(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '[reply]') };
    case 'image': case 'video': case 'document': case 'audio': case 'sticker': {
      const media = m[m.type] ?? {};
      const label = { image: 'Photo', video: 'Video', document: 'Document', audio: 'Voice note', sticker: 'Sticker' }[m.type as string];
      return { kind: m.type, body: [`[${label}${media.filename ? `: ${media.filename}` : ''}]`, media.caption].filter(Boolean).join(' ') };
    }
    case 'location': return { kind: 'location', body: `[Location] https://maps.google.com/?q=${m.location?.latitude},${m.location?.longitude}${m.location?.name ? ` ${m.location.name}` : ''}` };
    case 'contacts': return { kind: 'other', body: `[Contact] ${m.contacts?.[0]?.name?.formatted_name ?? ''}`.trim() };
    default: return { kind: 'other', body: `[${m?.type ?? 'message'} not shown here; open WhatsApp to see it]` };
  }
}
