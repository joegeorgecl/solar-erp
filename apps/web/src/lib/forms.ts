import { get, post } from './api';
import { shrinkPhoto } from './field';

export type FormFieldType = 'HEADING' | 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'YES_NO' | 'CHOICE' | 'MULTI' | 'DATE' | 'PHOTO' | 'VIDEO' | 'SIGNATURE';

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
  { value: 'VIDEO', label: 'Video (e.g. 360° roof walk-round)' },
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

export const MAX_VIDEO_MB = 200;

/**
 * Sends a video in 4 MB pieces (one request each, so no upload limit gets in the way), then returns its key.
 * `onProgress` gets 0–1 as the pieces arrive.
 */
export async function uploadVideo(file: File, onProgress: (done: number) => void): Promise<string> {
  const type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : /\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4');
  if (!['video/mp4', 'video/quicktime', 'video/webm'].includes(type)) throw new Error('Use an MP4, MOV or WebM video');
  if (file.size > MAX_VIDEO_MB * 1024 * 1024) throw new Error(`The video is too big (${MAX_VIDEO_MB} MB at most). Record a shorter one or at a lower quality.`);
  const { id, partSize } = await post<{ id: string; partSize: number }>('/files/video/start', { kind: 'form', type, size: file.size });
  const parts = Math.ceil(file.size / partSize);
  for (let i = 0; i < parts; i++) {
    const bytes = new Uint8Array(await file.slice(i * partSize, (i + 1) * partSize).arrayBuffer());
    let bin = '';
    for (let j = 0; j < bytes.length; j += 0x8000) bin += String.fromCharCode(...bytes.subarray(j, j + 0x8000));
    for (let attempt = 0; ; attempt++) {
      try { await post(`/files/video/${id}/part`, { index: i, data: btoa(bin) }); break; }
      catch (e) { if (attempt >= 2) throw e; await new Promise((r) => setTimeout(r, 1500)); } // a weak signal on the roof: try a piece again
    }
    onProgress((i + 1) / parts);
  }
  return (await post<{ key: string }>(`/files/video/${id}/finish`)).key;
}

/** A link a <video> tag can play from (it cannot send the login header); good for two hours. */
export const videoLink = async (key: string) => (await get<{ url: string }>(`/files/link?key=${encodeURIComponent(key)}`)).url;

export async function uploadSignature(dataUrl: string): Promise<string> {
  return (await post<{ key: string }>('/files', { kind: 'form', data: dataUrl })).key;
}
