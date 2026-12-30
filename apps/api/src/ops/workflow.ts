import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, Project, ProjectStep } from '@prisma/client';
import { AuthContext } from '../common/auth';
import { dayKey } from '../common/dates';
import { notify, usersWithPermission } from '../common/notify';
import { nextCode } from '../common/numbering';
import { Tx } from '../prisma/prisma.service';
import { OPEN_TICKET, startPlannedAmcs, ticketEvent } from '../amc/amc';
import { assertRequiredForms } from '../forms/forms';

export const TRACKS = ['work', 'docs'] as const;
export type Track = (typeof TRACKS)[number];

/** One step of a workflow template. Stored as JSON on workflow_templates.steps. */
export interface TemplateStep {
  key: string;
  track: Track;
  name: string;
  days: number; // due this many days after the project starts
  roleId?: string | null; // who normally does it
  dependsOn: string[]; // keys of steps that must be done first (either track)
  paymentKey?: string | null; // done by itself once the payment plan is paid up to this stage
  trigger?: Trigger | null; // done by itself on an inventory event
  docTypeIds?: string[]; // documents this step collects (document catalog)
}

/** Inventory events that can tick a step (used when the company has the inventory module). */
export const TRIGGERS = {
  boq_drafted: 'Material list saved',
  boq_confirmed: 'Material list confirmed (stock reserved)',
  dispatched: 'All material dispatched',
  delivered: 'All material delivered',
} as const;
export type Trigger = keyof typeof TRIGGERS;

/** A customer payment stage: pct of the contract value. */
export interface PaymentStage {
  key: string;
  label: string;
  pct: number;
}

// ── The template every company starts with: a rooftop solar job. Roles are matched by name. ──

const DEFAULT_STEPS: (Omit<TemplateStep, 'roleId'> & { role?: string })[] = [
  { key: 'material_list', track: 'work', name: 'Material list prepared', days: 2, dependsOn: [], role: 'Project Manager', trigger: 'boq_drafted' },
  { key: 'material_confirm', track: 'work', name: 'Material list confirmed', days: 4, dependsOn: ['material_list'], role: 'Project Manager', trigger: 'boq_confirmed' },
  { key: 'dispatch', track: 'work', name: 'Material packed and dispatched', days: 10, dependsOn: ['material_confirm', 'material_payment'], role: 'Project Manager', trigger: 'dispatched' },
  { key: 'installation', track: 'work', name: 'Installation done', days: 14, dependsOn: ['dispatch'], role: 'Technician' },
  { key: 'qc', track: 'work', name: 'Quality check and commissioning', days: 16, dependsOn: ['installation'], role: 'Project Manager' },
  { key: 'advance', track: 'docs', name: 'Advance payment received', days: 1, dependsOn: [], paymentKey: 'advance', role: 'Accounts' },
  { key: 'feasibility', track: 'docs', name: 'Utility feasibility approved', days: 7, dependsOn: ['advance'], role: 'Project Manager' },
  { key: 'registration', track: 'docs', name: 'Registered on the subsidy portal', days: 9, dependsOn: ['feasibility'], role: 'Project Manager' },
  { key: 'material_payment', track: 'docs', name: 'Material payment received', days: 9, dependsOn: ['advance'], paymentKey: 'material', role: 'Accounts' },
  { key: 'completion_file', track: 'docs', name: 'Completion file submitted', days: 20, dependsOn: ['qc', 'registration'], role: 'Project Manager' },
  { key: 'meter', track: 'docs', name: 'Net meter installed', days: 30, dependsOn: ['completion_file'], role: 'Project Manager' },
  { key: 'final_payment', track: 'docs', name: 'Final payment received', days: 32, dependsOn: ['qc'], paymentKey: 'final', role: 'Accounts' },
  { key: 'subsidy', track: 'docs', name: 'Subsidy claimed', days: 45, dependsOn: ['meter'], role: 'Project Manager' },
];
const DEFAULT_PLAN: PaymentStage[] = [
  { key: 'advance', label: 'Advance', pct: 20 },
  { key: 'material', label: 'Before material dispatch', pct: 70 },
  { key: 'final', label: 'After commissioning', pct: 10 },
];
const DEFAULT_DOCS = ['Aadhaar copy', 'Electricity bill', 'Signed agreement', 'Site photos', 'Completion certificate'];

/** Makes sure the company has at least one workflow template, so a won order always has something to start from. */
export async function ensureOpsDefaults(tx: Tx, companyId: string) {
  if (await tx.workflowTemplate.count()) return;
  const roles = await tx.role.findMany({ select: { id: true, name: true } });
  const steps: TemplateStep[] = DEFAULT_STEPS.map(({ role, ...s }) => ({ ...s, roleId: roles.find((r) => r.name === role)?.id ?? null }));
  await tx.workflowTemplate.create({
    data: { companyId, name: 'Rooftop solar', isDefault: true, steps: steps as unknown as Prisma.InputJsonValue, paymentPlan: DEFAULT_PLAN as unknown as Prisma.InputJsonValue, documents: DEFAULT_DOCS },
  });
}

/** Checks a template's steps and payment plan; returns them cleaned. Throws a readable 400 on any problem. */
export function checkTemplate(steps: TemplateStep[], plan: PaymentStage[]) {
  if (!steps.length) throw new BadRequestException('Add at least one step');
  const keys = new Set<string>();
  for (const s of steps) {
    if (!/^[a-z0-9_]{1,40}$/.test(s.key)) throw new BadRequestException(`Step "${s.name}": key must be lowercase letters, digits or _`);
    if (keys.has(s.key)) throw new BadRequestException(`Two steps share the key "${s.key}"`);
    keys.add(s.key);
  }
  const planKeys = new Set(plan.map((p) => p.key));
  if (planKeys.size !== plan.length) throw new BadRequestException('Two payment stages share a key');
  const total = plan.reduce((a, p) => a + p.pct, 0);
  if (plan.length && Math.abs(total - 100) > 0.01) throw new BadRequestException(`Payment stages add up to ${total}%, not 100%`);
  for (const s of steps) {
    for (const d of s.dependsOn) {
      if (!keys.has(d)) throw new BadRequestException(`"${s.name}" waits on a step that does not exist (${d})`);
      if (d === s.key) throw new BadRequestException(`"${s.name}" cannot wait on itself`);
    }
    if (s.paymentKey && !planKeys.has(s.paymentKey)) throw new BadRequestException(`"${s.name}" is tied to a payment stage that does not exist`);
    if (s.trigger && !(s.trigger in TRIGGERS)) throw new BadRequestException(`"${s.name}" has an unknown automatic trigger`);
    if (s.trigger && s.paymentKey) throw new BadRequestException(`"${s.name}" cannot tick on both a payment and a material event`);
  }
  const trig = steps.filter((s) => s.trigger).map((s) => s.trigger);
  if (new Set(trig).size !== trig.length) throw new BadRequestException('Each material event can tick only one step');
  // No loops: repeatedly take steps whose dependencies are all taken.
  const done = new Set<string>();
  let progress = true;
  while (progress) {
    progress = false;
    for (const s of steps) if (!done.has(s.key) && s.dependsOn.every((d) => done.has(d))) { done.add(s.key); progress = true; }
  }
  if (done.size !== steps.length) {
    const stuck = steps.filter((s) => !done.has(s.key)).map((s) => s.name);
    throw new BadRequestException(`These steps wait on each other in a loop: ${stuck.join(', ')}`);
  }
  return { steps: steps.map((s) => ({ ...s, name: s.name.trim(), dependsOn: [...new Set(s.dependsOn)], docTypeIds: [...new Set(s.docTypeIds ?? [])] })), plan: plan.map((p) => ({ ...p, label: p.label.trim() })) };
}

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
/** "Today" in the company's zone, as a date-only value (UTC midnight), to compare with @db.Date columns. */
export const today = (tz: string) => new Date(dayKey(tz, new Date()) + 'T00:00:00Z');

/** A step can be worked on once every step it waits on is done or skipped. */
export function isLocked(step: Pick<ProjectStep, 'dependsOn'>, all: Pick<ProjectStep, 'key' | 'status'>[]) {
  return step.dependsOn.some((k) => {
    const d = all.find((s) => s.key === k);
    return d && d.status === 'PENDING';
  });
}

/** Which projects the caller sees: all, or those they manage or have a step in. */
export function projectScope(auth: AuthContext): Prisma.ProjectWhereInput {
  if (auth.permissions.has('projects.view_all') || auth.permissions.has('projects.manage')) return {};
  return { OR: [{ managerId: auth.id }, { steps: { some: { ownerId: auth.id } } }] };
}

export interface NewProject {
  leadId?: string | null;
  quoteId?: string | null;
  templateId?: string | null;
  name: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  regionId?: string | null;
  siteLat?: number | null;
  locationLink?: string | null;
  siteLng?: number | null;
  segment?: string | null;
  systemType?: string | null;
  capacityKw?: number | null;
  value: number;
  financing?: string;
  loanBank?: string | null;
  managerId?: string | null;
  startDate?: string | null; // YYYY-MM-DD; today when missing
  notes?: string | null;
  // Site and KSEB details carried over from the lead
  state?: string | null;
  district?: string | null;
  roofType?: string | null;
  consumerNumber?: string | null;
  closure?: { ksebPhone?: string | null; aadhaarNumber?: string | null; ownershipChange?: boolean | null; nameChange?: boolean | null; loadChange?: boolean | null };
}

/** Creates a project and its steps from a template, within the plan's project limit. */
export async function createProject(tx: Tx, ctx: { companyId: string; actorId: string | null; tz: string }, input: NewProject) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId }, include: { plan: true } });
  const used = await tx.project.count();
  if (used >= company.plan.maxProjects) {
    throw new ForbiddenException(`Your ${company.plan.name} plan allows ${company.plan.maxProjects.toLocaleString('en-IN')} projects and all are used. Upgrade your plan to add more.`);
  }
  await ensureOpsDefaults(tx, ctx.companyId);
  const template = input.templateId
    ? await tx.workflowTemplate.findFirst({ where: { id: input.templateId, active: true } })
    : (await tx.workflowTemplate.findFirst({ where: { isDefault: true, active: true } })) ?? (await tx.workflowTemplate.findFirst({ where: { active: true }, orderBy: { createdAt: 'asc' } }));
  if (!template) throw new BadRequestException('There is no active workflow template. Add one in Operations settings.');
  const steps = template.steps as unknown as TemplateStep[];
  const start = input.startDate ? new Date(input.startDate + 'T00:00:00Z') : today(ctx.tz);

  // Who does each step: the manager if they hold the step's role, else the only active person with that role.
  const roleIds = [...new Set(steps.map((s) => s.roleId).filter((x): x is string => !!x))];
  const holders = await tx.userRole.findMany({ where: { roleId: { in: roleIds }, user: { status: 'ACTIVE' } }, select: { roleId: true, userId: true } });
  const ownerFor = (roleId?: string | null) => {
    if (!roleId) return null;
    const people = holders.filter((h) => h.roleId === roleId).map((h) => h.userId);
    if (input.managerId && people.includes(input.managerId)) return input.managerId;
    return people.length === 1 ? people[0] : null;
  };

  const project = await tx.project.create({
    data: {
      companyId: ctx.companyId,
      code: await nextCode(tx, ctx.companyId, 'project', ctx.tz),
      leadId: input.leadId ?? null, quoteId: input.quoteId ?? null, templateId: template.id,
      name: input.name.trim(), phone: input.phone.trim(), email: input.email || null, address: input.address || null, city: input.city || null, pincode: input.pincode || null,
      regionId: input.regionId ?? null, siteLat: input.siteLat ?? null, siteLng: input.siteLng ?? null, locationLink: input.locationLink ?? null,
      segment: input.segment || null, systemType: input.systemType || null, capacityKw: input.capacityKw ?? null, value: input.value,
      financing: input.financing ?? 'cash', loanBank: input.financing === 'loan' ? input.loanBank || null : null,
      managerId: input.managerId ?? null, startDate: start, targetDate: addDays(start, Math.max(0, ...steps.map((s) => s.days))),
      state: input.state || null, district: input.district || null, roofType: input.roofType || null, consumerNumber: input.consumerNumber || null,
      ksebPhone: input.closure?.ksebPhone ?? null, aadhaarNumber: input.closure?.aadhaarNumber ?? null,
      ownershipChange: input.closure?.ownershipChange ?? null, nameChange: input.closure?.nameChange ?? null, loadChange: input.closure?.loadChange ?? null,
      notes: input.notes || null, paymentPlan: template.paymentPlan as Prisma.InputJsonValue, documents: template.documents, createdById: ctx.actorId,
      warehouseId: (await tx.warehouse.findFirst({ where: { isDefault: true, active: true }, select: { id: true } }))?.id ?? null,
    },
  });
  await tx.projectStep.createMany({
    data: steps.map((s, i) => ({
      companyId: ctx.companyId, projectId: project.id, key: s.key, track: s.track, name: s.name, sort: i, dependsOn: s.dependsOn,
      paymentKey: s.paymentKey ?? null, trigger: s.trigger ?? null, ownerId: ownerFor(s.roleId), dueDate: addDays(start, s.days),
    })),
  });
  await addDocChecklist(tx, ctx.companyId, project.id, steps);
  await event(tx, ctx.companyId, project.id, ctx.actorId, `Project created from the "${template.name}" workflow`);
  const owners = await tx.projectStep.findMany({ where: { projectId: project.id, ownerId: { not: null } }, select: { ownerId: true } });
  const tellIds = [...new Set([input.managerId, ...owners.map((o) => o.ownerId)].filter((x): x is string => !!x))];
  await notify(tx, ctx.companyId, ctx.actorId, tellIds, { kind: 'project_assigned', title: `New project ${project.code}: ${project.name}`, body: 'You have steps in this project', link: `/ops/projects/${project.id}` });
  return project;
}

export function event(tx: Tx, companyId: string, projectId: string, userId: string | null, text: string) {
  return tx.projectEvent.create({ data: { companyId, projectId, userId, text } });
}

/** Total the customer has paid on a project (confirmed receipts less confirmed refunds). */
export async function paidTotal(tx: Tx, projectId: string) {
  const rows = await tx.customerPayment.groupBy({ by: ['refund'], where: { projectId, status: 'CONFIRMED' }, _sum: { amount: true } });
  const sum = (r: boolean) => rows.find((x) => x.refund === r)?._sum.amount?.toNumber() ?? 0;
  return sum(false) - sum(true);
}

/**
 * Payment steps follow the money: a step tied to a payment stage is done once the customer has paid the plan up to and
 * including that stage, and goes back to pending if a refund or rejection takes the total below it.
 */
export async function syncPaymentSteps(tx: Tx, companyId: string, projectId: string, actorId: string | null) {
  const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, include: { steps: true } });
  const plan = project.paymentPlan as unknown as PaymentStage[];
  const value = project.value.toNumber();
  if (!value || !plan.length) return;
  const paid = await paidTotal(tx, projectId);
  let cumulative = 0;
  for (const stage of plan) {
    cumulative += stage.pct;
    const due = Math.round((value * cumulative) / 100);
    const covered = paid + 1 >= due; // a rupee of rounding is fine
    for (const s of project.steps.filter((x) => x.paymentKey === stage.key)) {
      if (covered && s.status === 'PENDING') {
        await tx.projectStep.update({ where: { id: s.id }, data: { status: 'DONE', doneAt: new Date(), doneById: actorId, note: `Paid ₹${paid.toLocaleString('en-IN')} of ₹${due.toLocaleString('en-IN')} due` } });
        await event(tx, companyId, projectId, actorId, `${s.name}: done (payment received)`);
      } else if (!covered && s.status === 'DONE' && s.doneAt) {
        await tx.projectStep.update({ where: { id: s.id }, data: { status: 'PENDING', doneAt: null, doneById: null, note: null } });
        await event(tx, companyId, projectId, actorId, `${s.name}: back to pending (paid total fell below ₹${due.toLocaleString('en-IN')})`);
      }
    }
  }
  await settleStatus(tx, companyId, projectId, actorId);
}

/** An active project with every step done becomes completed; a completed one with a step reopened becomes active again. */
export async function settleStatus(tx: Tx, companyId: string, projectId: string, actorId: string | null) {
  const p = await tx.project.findUniqueOrThrow({ where: { id: projectId }, include: { steps: { select: { status: true } } } });
  const allDone = p.steps.length > 0 && p.steps.every((s) => s.status !== 'PENDING');
  if (p.status === 'ACTIVE' && allDone) {
    await tx.project.update({ where: { id: projectId }, data: { status: 'COMPLETED', completedAt: new Date() } });
    await event(tx, companyId, projectId, actorId, 'Project completed: every step is done');
    const managers = [p.managerId, ...(await usersWithPermission(tx, 'projects.manage'))].filter((x): x is string => !!x);
    await notify(tx, companyId, actorId, [...new Set(managers)], { kind: 'project_completed', title: `Project ${p.code} completed`, body: p.name, link: `/ops/projects/${p.id}` });
    await startPlannedAmcs(tx, companyId, projectId, actorId);
  } else if (p.status === 'COMPLETED' && !allDone) {
    await tx.project.update({ where: { id: projectId }, data: { status: 'ACTIVE', completedAt: null } });
    await event(tx, companyId, projectId, actorId, 'Project reopened: a step is pending again');
  }
}

const OPEN_PROJECT = { status: { in: ['ACTIVE', 'ON_HOLD'] as ('ACTIVE' | 'ON_HOLD')[] } };

/** What a person still has on their plate in running projects. */
export async function openWork(tx: Tx, userId: string) {
  const [steps, projects, issues, tickets] = await Promise.all([
    tx.projectStep.count({ where: { ownerId: userId, status: 'PENDING', project: OPEN_PROJECT } }),
    tx.project.count({ where: { managerId: userId, ...OPEN_PROJECT } }),
    tx.projectIssue.count({ where: { assignedToId: userId, status: 'OPEN', project: OPEN_PROJECT } }),
    tx.serviceTicket.count({ where: { assignedToId: userId, status: { in: [...OPEN_TICKET] } } }),
  ]);
  return { steps, projects, issues, tickets, total: steps + projects + issues + tickets };
}

/** Move a leaving person's open steps, managed projects, open issues and service tickets to someone else, or leave them unassigned (toId null). */
export async function handOverWork(tx: Tx, companyId: string, actorId: string, fromId: string, toId: string | null) {
  const [from, to] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: fromId }, select: { name: true } }),
    toId ? tx.user.findUniqueOrThrow({ where: { id: toId }, select: { name: true } }) : null,
  ]);
  const steps = await tx.projectStep.findMany({ where: { ownerId: fromId, status: 'PENDING', project: OPEN_PROJECT }, select: { id: true, projectId: true } });
  const managed = await tx.project.findMany({ where: { managerId: fromId, ...OPEN_PROJECT }, select: { id: true } });
  const issues = await tx.projectIssue.findMany({ where: { assignedToId: fromId, status: 'OPEN', project: OPEN_PROJECT }, select: { id: true, projectId: true } });
  await tx.projectStep.updateMany({ where: { id: { in: steps.map((s) => s.id) } }, data: { ownerId: toId } });
  await tx.project.updateMany({ where: { id: { in: managed.map((p) => p.id) } }, data: { managerId: toId } });
  await tx.projectIssue.updateMany({ where: { id: { in: issues.map((i) => i.id) } }, data: { assignedToId: toId } });
  // Service tickets keep their visit date with the new person; with nobody to take them they go back to the queue.
  const tickets = await tx.serviceTicket.findMany({ where: { assignedToId: fromId, status: { in: [...OPEN_TICKET] } }, select: { id: true } });
  await tx.serviceTicket.updateMany({
    where: { id: { in: tickets.map((t) => t.id) } },
    data: toId ? { assignedToId: toId } : { assignedToId: null, scheduledFor: null, status: 'OPEN', rescheduleNote: null },
  });
  for (const t of tickets) await ticketEvent(tx, companyId, t.id, actorId, to ? `${from.name} left; handed over to ${to.name}` : `${from.name} left; back in the queue`);

  const projectIds = [...new Set([...steps.map((s) => s.projectId), ...managed.map((p) => p.id), ...issues.map((i) => i.projectId)])];
  const text = to ? `${from.name}'s work handed over to ${to.name}` : `${from.name} left; their work is now unassigned`;
  for (const pid of projectIds) await event(tx, companyId, pid, actorId, text);
  if (toId && (projectIds.length || tickets.length)) {
    const parts = [steps.length && `${steps.length} step${steps.length > 1 ? 's' : ''}`, managed.length && `${managed.length} project${managed.length > 1 ? 's' : ''} to manage`, issues.length && `${issues.length} open issue${issues.length > 1 ? 's' : ''}`, tickets.length && `${tickets.length} service ticket${tickets.length > 1 ? 's' : ''}`].filter(Boolean);
    await notify(tx, companyId, actorId, [toId], { kind: 'handover', title: `You took over ${from.name}'s work`, body: parts.join(', '), link: projectIds.length ? '/ops/projects' : '/' });
  }
  return { steps: steps.length, projects: managed.length, issues: issues.length, tickets: tickets.length };
}

/**
 * Ticks steps whose inventory event has happened (material list saved or confirmed, everything sent or delivered).
 * Only open steps are ticked; runs again after each tick since one step can open the next.
 */
export async function syncTriggers(tx: Tx, companyId: string, projectId: string, actorId: string | null) {
  const p = await tx.project.findUniqueOrThrow({
    where: { id: projectId },
    include: { steps: true, materials: { select: { qty: true, dispatched: true } }, dispatches: { where: { status: { not: 'CANCELLED' } }, select: { status: true } } },
  });
  if (p.status !== 'ACTIVE') return;
  const sent = p.materials.length > 0 && p.materials.every((m) => m.dispatched.gte(m.qty));
  const met: Record<Trigger, boolean> = {
    boq_drafted: p.boqStatus !== 'none' && p.materials.length > 0,
    boq_confirmed: p.boqStatus === 'confirmed',
    dispatched: sent,
    delivered: sent && p.dispatches.length > 0 && p.dispatches.every((d) => d.status === 'DELIVERED'),
  };
  const steps = p.steps.map((s) => ({ ...s }));
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of steps) {
      if (s.status !== 'PENDING' || !s.trigger || !met[s.trigger as Trigger] || isLocked(s, steps)) continue;
      s.status = 'DONE';
      changed = true;
      await tx.projectStep.update({ where: { id: s.id }, data: { status: 'DONE', doneAt: new Date(), doneById: actorId, note: TRIGGERS[s.trigger as Trigger] } });
      await event(tx, companyId, projectId, actorId, `${s.name}: done (${TRIGGERS[s.trigger as Trigger].toLowerCase()})`);
    }
  }
  await settleStatus(tx, companyId, projectId, actorId);
}

/**
 * The documents each step collects, from the template's checklist. Steps that already have items are left alone,
 * so this also fills in projects made before the checklist existed.
 */
export async function addDocChecklist(tx: Tx, companyId: string, projectId: string, steps: Pick<TemplateStep, 'key' | 'docTypeIds'>[]) {
  const wanted = steps.filter((s) => s.docTypeIds?.length);
  if (!wanted.length) return 0;
  const [rows, types, have] = await Promise.all([
    tx.projectStep.findMany({ where: { projectId, key: { in: wanted.map((s) => s.key) } }, select: { id: true, key: true } }),
    tx.docType.findMany({ where: { id: { in: wanted.flatMap((s) => s.docTypeIds!) }, retired: false }, select: { id: true, name: true } }),
    tx.projectDocItem.findMany({ where: { projectId }, select: { stepId: true, docTypeId: true } }),
  ]);
  const data = wanted.flatMap((s) => {
    const step = rows.find((r) => r.key === s.key);
    if (!step) return [];
    return s.docTypeIds!.map((id) => types.find((t) => t.id === id)).filter((t): t is { id: string; name: string } => !!t)
      .filter((t) => !have.some((h) => h.stepId === step.id && h.docTypeId === t.id))
      .map((t) => ({ companyId, projectId, stepId: step.id, docTypeId: t.id, name: t.name }));
  });
  if (data.length) await tx.projectDocItem.createMany({ data });
  return data.length;
}

/**
 * Marks a pending step done: checks it can be done (project running, not waiting on others, not paid-by-itself,
 * QC checklists filled, every document collected), records it and tells the owners of the steps it unlocks.
 */
export async function completeStep(
  tx: Tx, auth: { id: string; companyId: string }, p: Pick<Project, 'id' | 'code' | 'name' | 'status' | 'value'>,
  steps: ProjectStep[], s: ProjectStep, note?: string | null, photos?: string[],
) {
  if (p.status !== 'ACTIVE') throw new BadRequestException(p.status === 'ON_HOLD' ? 'The project is on hold' : 'The project is closed');
  if (s.status !== 'PENDING') throw new BadRequestException('This step is already done');
  if (s.paymentKey && p.value.toNumber() > 0) throw new BadRequestException('This step ticks itself once the payment is confirmed. Log the payment, or skip the step.');
  if (isLocked(s, steps)) {
    const waiting = s.dependsOn.map((k) => steps.find((x) => x.key === k)).filter((x) => x?.status === 'PENDING').map((x) => x!.name);
    throw new BadRequestException(`Waiting on: ${waiting.join(', ')}`);
  }
  await assertRequiredForms(tx, { stepId: s.id }, 'QC', s.key);
  const missing = await tx.projectDocItem.findMany({ where: { stepId: s.id, status: { in: ['OUTSTANDING', 'REQUESTED'] } }, select: { name: true } });
  if (missing.length) throw new BadRequestException(`Collect first: ${missing.map((m) => m.name).join(', ')} (or mark them not needed)`);
  await tx.projectStep.update({ where: { id: s.id }, data: { status: 'DONE', doneAt: new Date(), doneById: auth.id, note: note?.trim() || null, photos: photos ?? [] } });
  await event(tx, auth.companyId, p.id, auth.id, `${s.name}: done${note?.trim() ? ` · ${note.trim()}` : ''}`);
  // Tell the owners of steps that this one just unlocked.
  const after = steps.map((x) => (x.id === s.id ? { ...x, status: 'DONE' as const } : x));
  const unlocked = after.filter((x) => x.status === 'PENDING' && x.dependsOn.includes(s.key) && !isLocked(x, after) && x.ownerId);
  for (const u of unlocked) {
    await notify(tx, auth.companyId, auth.id, [u.ownerId], { kind: 'step_ready', title: `Ready to start: ${u.name}`, body: `${p.code} · ${p.name}`, link: u.track === 'docs' ? `/docs/cases/${p.id}` : `/ops/projects/${p.id}` });
  }
}
