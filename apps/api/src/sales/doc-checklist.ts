import { BadRequestException } from '@nestjs/common';

/** One paper on the lead's document checklist. files > 1: e.g. Aadhaar front and back in one entry, or two photos of a bill. */
export interface ChecklistDoc { name: string; required: boolean; files: number }

export const MAX_FILES_PER_DOC = 5;

/** What a new company starts with; it can change it in Sales settings → Order closing. */
export const STANDARD_DOCS: ChecklistDoc[] = [
  { name: 'Aadhaar card front', required: true, files: 1 },
  { name: 'Aadhaar card back', required: true, files: 1 },
  { name: 'PAN card', required: false, files: 1 },
  { name: 'Latest electricity bill', required: true, files: 2 },
  { name: 'Bank passbook or cancelled cheque', required: false, files: 1 },
  { name: 'Land tax copy', required: false, files: 1 },
  { name: 'Geotagged property photo', required: false, files: 1 },
];

export const standardDocsData = () => ({
  closureDocs: STANDARD_DOCS.map((d) => d.name),
  optionalDocs: STANDARD_DOCS.filter((d) => !d.required).map((d) => d.name),
  docFiles: Object.fromEntries(STANDARD_DOCS.filter((d) => d.files > 1).map((d) => [d.name, d.files])),
});

const filesOf = (docFiles: unknown, name: string) => {
  const n = docFiles && typeof docFiles === 'object' ? Number((docFiles as Record<string, unknown>)[name]) : NaN;
  return Number.isInteger(n) && n > 1 ? Math.min(n, MAX_FILES_PER_DOC) : 1;
};

export function checklistOf(c: { closureDocs: string[]; optionalDocs: string[]; docFiles: unknown }): ChecklistDoc[] {
  return c.closureDocs.map((name) => ({ name, required: !c.optionalDocs.includes(name), files: filesOf(c.docFiles, name) }));
}

/** "Latest electricity bill (1 of 2 files)" for each required paper not fully uploaded. */
export function missingDocs(list: ChecklistDoc[], onFile: { name: string; part: number }[]) {
  const out: string[] = [];
  for (const d of list.filter((x) => x.required)) {
    const have = new Set(onFile.filter((f) => f.name === d.name && f.part <= d.files).map((f) => f.part)).size;
    if (have < d.files) out.push(d.files > 1 ? `${d.name} (${have} of ${d.files} files)` : d.name);
  }
  return out;
}

/** Keeps only counts above 1 for names on the checklist; refuses anything else. */
export function cleanDocFiles(input: Record<string, unknown> | undefined, names: string[]) {
  if (input === undefined) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(input)) {
    const name = k.trim();
    if (!names.includes(name)) continue;
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > MAX_FILES_PER_DOC) {
      throw new BadRequestException(`"${name}": files must be a whole number from 1 to ${MAX_FILES_PER_DOC}`);
    }
    if ((v as number) > 1) out[name] = v as number;
  }
  return out;
}

/** The label a file carries in approvals and on the project: "Latest electricity bill (2)" for the second file. */
export const docLabel = (d: { name: string; part: number }) => (d.part > 1 ? `${d.name} (${d.part})` : d.name);
