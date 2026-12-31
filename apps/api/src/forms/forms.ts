import { BadRequestException } from '@nestjs/common';
import { isVideoKey, ownsKey } from '../common/files.controller';
import type { Tx } from '../prisma/prisma.service';
import { DEFAULT_FORMS, type FormField, type FormFieldType } from './default-forms';

export type { FormField, FormFieldType };

export const FIELD_TYPES: FormFieldType[] = ['HEADING', 'TEXT', 'LONG_TEXT', 'NUMBER', 'YES_NO', 'CHOICE', 'MULTI', 'DATE', 'PHOTO', 'VIDEO', 'SIGNATURE'];
export const MAX_PHOTOS = 10;

export type Applies = 'SURVEY' | 'SERVICE' | 'QC';
/** Where a form is filled: a site survey visit, a service ticket or a project step. */
export type FormPlace = { visitId: string } | { ticketId: string } | { stepId: string };

/** Gives every company its starter forms (called when a company is created). */
export async function seedForms(tx: Tx, companyId: string) {
  await tx.formTemplate.createMany({
    data: DEFAULT_FORMS.map((d, i) => ({ companyId, name: d.name, appliesTo: d.appliesTo, typeKeys: d.typeKeys ?? [], fields: d.fields as object[], sortOrder: i })),
  });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'field';

/**
 * Checks the fields a manager designed and gives each a stable key.
 * Existing keys are kept, so answers already given still line up after the form is edited.
 */
export function cleanFields(input: unknown): FormField[] {
  if (!Array.isArray(input)) throw new BadRequestException('fields should be a list');
  if (input.length > 100) throw new BadRequestException('A form can have at most 100 fields');
  const used = new Set<string>();
  const out = input.map((raw: any, i): FormField => {
    const where = `Field ${i + 1}`;
    const label = typeof raw?.label === 'string' ? raw.label.trim().replace(/\s+/g, ' ') : '';
    if (!label) throw new BadRequestException(`${where}: give it a name`);
    if (label.length > 120) throw new BadRequestException(`${where}: the name is too long`);
    if (!FIELD_TYPES.includes(raw.type)) throw new BadRequestException(`${where}: unknown type`);
    const type = raw.type as FormFieldType;
    let key = typeof raw.key === 'string' && /^[a-z0-9_]{1,40}$/.test(raw.key) ? raw.key : slug(label);
    for (let n = 2; used.has(key); n++) key = `${slug(label).slice(0, 36)}_${n}`;
    used.add(key);
    const f: FormField = { key, label, type };
    if (type === 'CHOICE' || type === 'MULTI') {
      const options = Array.isArray(raw.options) ? [...new Set(raw.options.map((o: unknown) => String(o).trim()).filter(Boolean))] as string[] : [];
      if (options.length < 2) throw new BadRequestException(`${label}: give at least two options`);
      if (options.length > 30 || options.some((o) => o.length > 80)) throw new BadRequestException(`${label}: too many or too long options`);
      f.options = options;
    }
    if (type !== 'HEADING' && raw.required) f.required = true;
    if (type === 'NUMBER' && typeof raw.unit === 'string' && raw.unit.trim()) f.unit = raw.unit.trim().slice(0, 20);
    if (typeof raw.hint === 'string' && raw.hint.trim()) f.hint = raw.hint.trim().slice(0, 200);
    return f;
  });
  if (!out.some((f) => f.type !== 'HEADING')) throw new BadRequestException('Add at least one question');
  return out;
}

const isFilled = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

/**
 * Checks answers against the form's fields. Unknown keys are dropped, empty answers are allowed
 * (a form can be saved half-done); `complete` says whether every required field has an answer.
 */
export function cleanAnswers(companyId: string, fields: FormField[], input: Record<string, unknown>) {
  const answers: Record<string, unknown> = {};
  const missing: string[] = [];
  const ownFile = (k: unknown) => typeof k === 'string' && ownsKey(companyId, k) && k.includes('/form/') && !isVideoKey(k);
  const ownVideo = (k: unknown) => typeof k === 'string' && ownsKey(companyId, k) && k.includes('/form/') && isVideoKey(k);
  for (const f of fields) {
    if (f.type === 'HEADING') continue;
    const v = input?.[f.key];
    if (!isFilled(v)) {
      if (f.required) missing.push(f.label);
      continue;
    }
    const bad = (why: string): never => { throw new BadRequestException(`${f.label}: ${why}`); };
    switch (f.type) {
      case 'TEXT':
      case 'LONG_TEXT': {
        const s = String(v).trim();
        if (s.length > (f.type === 'TEXT' ? 500 : 3000)) bad('too long');
        if (s) answers[f.key] = s;
        else if (f.required) missing.push(f.label);
        break;
      }
      case 'NUMBER': {
        const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
        if (!Number.isFinite(n) || Math.abs(n) > 1e12) bad('enter a number');
        answers[f.key] = n;
        break;
      }
      case 'YES_NO':
        if (typeof v !== 'boolean') bad('answer yes or no');
        answers[f.key] = v;
        break;
      case 'CHOICE':
        if (!f.options?.includes(String(v))) bad('pick one of the options');
        answers[f.key] = String(v);
        break;
      case 'MULTI':
        if (!Array.isArray(v) || v.some((x) => !f.options?.includes(String(x)))) bad('pick from the options');
        answers[f.key] = f.options!.filter((o) => (v as unknown[]).map(String).includes(o));
        break;
      case 'DATE':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) bad('enter a date');
        answers[f.key] = v;
        break;
      case 'PHOTO':
        if (!Array.isArray(v) || v.length > MAX_PHOTOS || !v.every(ownFile)) bad('upload the photos again');
        answers[f.key] = v;
        break;
      case 'VIDEO':
        if (!ownVideo(v)) bad('upload the video again');
        answers[f.key] = v;
        break;
      case 'SIGNATURE':
        if (!ownFile(v)) bad('sign again');
        answers[f.key] = v;
        break;
    }
  }
  return { answers, complete: missing.length === 0, missing };
}

/** Service forms with no ticket types fit every ticket; QC checklists fit only the steps they name. */
function fitsHere(t: { typeKeys: string[] }, appliesTo: Applies, typeKey?: string) {
  if (appliesTo === 'QC') return !!typeKey && t.typeKeys.includes(typeKey);
  return !typeKey || !t.typeKeys.length || t.typeKeys.includes(typeKey);
}

/** The template list for one place a form is filled, with what has been filled so far. */
export async function formsFor(tx: Tx, where: FormPlace, appliesTo: Applies, typeKey?: string) {
  const [templates, responses] = await Promise.all([
    tx.formTemplate.findMany({ where: { appliesTo, active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    tx.formResponse.findMany({ where, include: { filledBy: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } }),
  ]);
  const fits = templates.filter((t) => fitsHere(t, appliesTo, typeKey));
  return {
    templates: fits.map((t) => ({ id: t.id, name: t.name, required: t.required, fields: t.fields })),
    responses,
  };
}

/** Throws when a required form for this visit or ticket has not been completed. */
export async function assertRequiredForms(tx: Tx, where: FormPlace, appliesTo: Applies, typeKey?: string) {
  const { templates, responses } = await formsFor(tx, where, appliesTo, typeKey);
  const open = templates.filter((t) => t.required && !responses.some((r) => r.templateId === t.id && r.complete));
  if (open.length) throw new BadRequestException(`Fill in ${open.map((t) => `"${t.name}"`).join(" and ")} first`);
}

/** Saves (or updates) one filled form. The template's current fields are copied in. */
export async function saveResponse(
  tx: Tx,
  companyId: string,
  userId: string,
  templateId: string,
  target: { visitId: string; leadId: string } | { ticketId: string; leadId: string | null } | { stepId: string; projectId: string; leadId: string | null },
  appliesTo: Applies,
  typeKey: string | undefined,
  input: Record<string, unknown>,
) {
  const t = await tx.formTemplate.findUnique({ where: { id: templateId } });
  if (!t || t.appliesTo !== appliesTo || !fitsHere(t, appliesTo, typeKey)) throw new BadRequestException('This form is not used here');
  const fields = t.fields as unknown as FormField[];
  const { answers, complete } = cleanAnswers(companyId, fields, input);
  const unique = 'visitId' in target ? { visitId_templateId: { visitId: target.visitId, templateId } }
    : 'ticketId' in target ? { ticketId_templateId: { ticketId: target.ticketId, templateId } }
    : { stepId_templateId: { stepId: target.stepId, templateId } };
  const existing = await tx.formResponse.findUnique({ where: unique });
  if (!existing && !t.active) throw new BadRequestException('This form is no longer used');
  const data = { name: t.name, fields: fields as object[], answers: answers as object, complete, filledById: userId };
  return existing
    ? tx.formResponse.update({ where: { id: existing.id }, data })
    : tx.formResponse.create({ data: { ...data, companyId, templateId, ...target } });
}
