import { post } from './api';
import { shrinkPhoto } from './field';

export type FormFieldType = 'HEADING' | 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'YES_NO' | 'CHOICE' | 'MULTI' | 'DATE' | 'PHOTO' | 'SIGNATURE';

export interface FormField {
  key: string;
  label: string;
  type: FormFieldType;
  options?: string[];
  required?: boolean;
  unit?: string;
  hint?: string;
}

export type Answers = Record<string, unknown>;

export interface FormTemplate {
  id: string;
  name: string;
  appliesTo: 'SURVEY' | 'SERVICE' | 'QC';
  typeKeys: string[];
  required: boolean;
  active: boolean;
  sortOrder: number;
  fields: FormField[];
  used: number;
}

export interface FormResponse {
  id: string;
  templateId: string;
  name: string;
  fields: FormField[];
  answers: Answers;
  complete: boolean;
  filledBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  visit?: { id: string; purpose: string; scheduledAt: string; status: string } | null;
}

/** What GET /…/forms returns for one visit or ticket. */
export interface FormsState {
  templates: { id: string; name: string; required: boolean; fields: FormField[] }[];
  responses: FormResponse[];
  canFill: boolean;
}

export const FIELD_TYPES: { value: FormFieldType; label: string }[] = [
  { value: 'TEXT', label: 'Short answer' },
  { value: 'LONG_TEXT', label: 'Long answer' },
  { value: 'NUMBER', label: 'Number' },
  { value: 'YES_NO', label: 'Yes / No' },
  { value: 'CHOICE', label: 'Pick one' },
  { value: 'MULTI', label: 'Pick any' },
  { value: 'DATE', label: 'Date' },
  { value: 'PHOTO', label: 'Photos' },
  { value: 'SIGNATURE', label: 'Signature' },
  { value: 'HEADING', label: 'Section heading' },
];

export const isAnswered = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

/** How many questions there are and how many have answers (headings don't count). */
export function progress(fields: FormField[], answers: Answers) {
  const qs = fields.filter((f) => f.type !== 'HEADING');
  return { total: qs.length, done: qs.filter((f) => isAnswered(answers[f.key])).length, missing: qs.filter((f) => f.required && !isAnswered(answers[f.key])).map((f) => f.label) };
}

export async function uploadFormPhoto(file: File): Promise<string> {
  const data = await shrinkPhoto(file);
  return (await post<{ key: string }>('/files', { kind: 'form', data })).key;
}

export async function uploadSignature(dataUrl: string): Promise<string> {
  return (await post<{ key: string }>('/files', { kind: 'form', data: dataUrl })).key;
}
