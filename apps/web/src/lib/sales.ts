import type { BrandEntry } from './sku-lists';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import type { Ref } from './types';

export type StageKind = 'OPEN' | 'WON' | 'LOST';
export type Intent = 'HOT' | 'WARM' | 'COLD';

export interface Stage {
  id: string;
  name: string;
  color: string;
  kind: StageKind;
  isDefault: boolean;
  sortOrder: number;
}

export interface CustomFieldDef {
  id: string;
  key: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'CHECKBOX' | 'CALCULATED';
  options: string[];
  formula: string | null;
  group: string | null;
  required: boolean;
  active: boolean;
  sortOrder: number;
}
export type CustomValues = Record<string, string | number | boolean | null>;

/** How a saved custom value reads on screen. */
export function showCustom(f: CustomFieldDef, v: unknown) {
  if (v === undefined || v === null || v === '') return '—';
  if (f.type === 'CHECKBOX') return v ? 'Yes' : 'No';
  if (f.type === 'DATE') return new Date(String(v) + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  if (f.type === 'NUMBER' || f.type === 'CALCULATED') return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return String(v);
}

export interface Source {
  id: string;
  name: string;
  active: boolean;
}

export interface Lead {
  id: string;
  code: string;
  name: string;
  phone: string;
  altPhone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  intent: Intent;
  segment: string | null;
  requirement: string | null;
  estimatedValue: number | null;
  nextFollowUpAt: string | null;
  lastActivityAt: string | null;
  latestRemark: string | null;
  closedAt: string | null;
  lostReason: string | null;
  createdAt: string;
  updatedAt: string;
  regionId: string | null;
  sourceId: string | null;
  stageId: string;
  assignedToId: string | null;
  stage: Pick<Stage, 'id' | 'name' | 'color' | 'kind'>;
  source: Ref | null;
  region: Ref | null;
  assignedTo: Ref | null;
  telecallerId: string | null;
  telecaller: Ref | null;
  managerId: string | null;
  manager: Ref | null;
  state: string | null;
  district: string | null;
  createdBy: Ref | null;
  custom: CustomValues;
  capacityKw: number | null;
  systemType: string | null;
  roofType: string | null;
  monthlyBill: number | null;
  monthlyUnits: number | null;
  subsidy: string | null;
  loanNeeded: boolean | null;
  panelProductId: string | null;
  inverterProductId: string | null;
  panelBrand: string | null;
  inverterBrand: string | null;
  batteryBrand: string | null;
  gstCategory: string | null;
  gstin: string | null;
  customerCode: string | null;
  consumerNumber: string | null;
  sectionCode: string | null;
}

export interface SystemProduct { id: string; name: string; brand: string | null; capacityKw: number | null; systemType: string | null }
export const productLabel = (p: SystemProduct) => [p.brand, p.name, p.capacityKw ? `${p.capacityKw} kW` : null].filter(Boolean).join(' · ');

export const SYSTEM_TYPES = ['On-grid', 'Off-grid', 'Hybrid'];
export const ROOF_TYPES = ['RCC flat', 'RCC sloped', 'Metal sheet', 'Tiled', 'Ground mount', 'Others'];
export const SEGMENTS = ['Residential', 'Commercial', 'Industrial', 'Agricultural'];
export const SUBSIDIES = ['PM Surya Ghar', 'State scheme', 'None', 'Not sure'];

/** A paper on the lead document checklist; files > 1 when it is collected as several files (two photos of a bill). */
export interface ChecklistDoc { name: string; required: boolean; files: number }

/** How many of a paper's files are on the lead. */
export const filesOnLead = (d: ChecklistDoc, docs: LeadDocument[]) => new Set(docs.filter((x) => x.name === d.name && x.part <= d.files).map((x) => x.part)).size;

export interface LeadDocument { id: string; name: string; part: number; key: string; fileName: string | null; createdAt: string; uploadedBy: Ref | null }

export interface Activity {
  id: string;
  type: 'CREATED' | 'NOTE' | 'CALL' | 'VISIT' | 'STAGE' | 'ASSIGN' | 'EDIT' | 'QUOTE';
  outcome: string | null;
  remark: string | null;
  data: any;
  createdAt: string;
  user: Ref | null;
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  dueAt: string | null;
  status: 'OPEN' | 'DONE';
  completedAt: string | null;
  createdAt: string;
  assignedTo: Ref;
  createdBy: Ref | null;
  lead: { id: string; code: string; name: string } | null;
  project?: { id: string; code: string; name: string } | null;
}

export interface LeadDetail extends Lead {
  activities: Activity[];
  tasks: Task[];
  duplicates: { id: string; code: string; name: string; phone: string; consumerNumber: string | null; stage: { name: string }; createdAt: string }[];
  ksebSection: { code: string; name: string } | null;
  quotes: { id: string; number: string; title: string | null; status: import('./quotes').QuoteStatus; total: number; createdAt: string }[];
  project: { id: string; code: string; status: import('./ops').ProjectStatus } | null;
  visits: { id: string; purpose: string; status: import('./field').VisitStatus; scheduledAt: string; checkInAt: string | null; checkOutAt: string | null; checkInDistance: number | null; outcome: string | null; photos: string[]; assignedTo: { id: string; name: string } | null }[];
  siteLat: number | null;
  siteLng: number | null;
  locationLink: string | null;
  closurePending: boolean;
  wonKw: number | null;
  panelProduct: (SystemProduct & { price: number }) | null;
  inverterProduct: (SystemProduct & { price: number }) | null;
  documents: LeadDocument[];
  calculated: Record<string, number | null>;
}

export interface LeadList {
  items: Lead[];
  total: number;
  page: number;
  pageSize: number;
  stageCounts: Record<string, number>;
  dueToday: number;
  overdue: number;
}

export interface SalesMeta {
  stages: Stage[];
  sources: Source[];
  regions: Ref[];
  users: Ref[];
  fields: CustomFieldDef[];
  panels: SystemProduct[];
  inverters: SystemProduct[];
  documents: ChecklistDoc[];
  skuCategories: string[];
  skuBrands: BrandEntry[];
  gstCategories: string[];
  formulaVariables: { name: string; label: string }[];
}

export function useSalesMeta() {
  return useQuery({ queryKey: ['sales-meta'], queryFn: () => get<SalesMeta>('/sales/meta'), staleTime: 60_000 });
}

/** Tailwind classes per stage colour (written out in full so Tailwind keeps them). */
export const STAGE_COLORS: Record<string, { badge: string; dot: string; head: string }> = {
  slate: { badge: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400', head: 'border-slate-300' },
  blue: { badge: 'bg-blue-50 text-blue-700', dot: 'bg-blue-500', head: 'border-blue-400' },
  cyan: { badge: 'bg-cyan-50 text-cyan-800', dot: 'bg-cyan-500', head: 'border-cyan-400' },
  indigo: { badge: 'bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500', head: 'border-indigo-400' },
  violet: { badge: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500', head: 'border-violet-400' },
  amber: { badge: 'bg-amber-50 text-amber-800', dot: 'bg-amber-500', head: 'border-amber-400' },
  green: { badge: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500', head: 'border-emerald-400' },
  red: { badge: 'bg-red-50 text-red-700', dot: 'bg-red-500', head: 'border-red-400' },
};
export const stageColor = (c: string) => STAGE_COLORS[c] ?? STAGE_COLORS.slate;

export const INTENT_STYLE: Record<Intent, string> = {
  HOT: 'bg-red-50 text-red-700 ring-red-600/20',
  WARM: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  COLD: 'bg-sky-50 text-sky-700 ring-sky-600/20',
};

export const CALL_OUTCOMES = ['Connected', 'No answer', 'Busy', 'Switched off', 'Wrong number', 'Call back later', 'Not interested'];

/** "2026-12-22T10:30" style value for <input type="datetime-local"> from an ISO string. */
export function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

/** Follow-up date in words with urgency: Overdue / Today / Tomorrow / date. */
export function followUpLabel(iso: string | null): { text: string; tone: 'red' | 'amber' | 'gray' } | null {
  if (!iso) return null;
  const d = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (diff < 0) return { text: `Overdue · ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`, tone: 'red' };
  if (diff === 0) return { text: `Today ${time}`, tone: 'amber' };
  if (diff === 1) return { text: `Tomorrow ${time}`, tone: 'gray' };
  return { text: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ` ${time}`, tone: 'gray' };
}

export const telLink = (p: string) => `tel:${p}`;
/** WhatsApp link. Assumes India (+91) for 10-digit numbers without a country code. */
export const waLink = (p: string) => {
  let d = p.replace(/\D/g, '');
  if (d.length === 10) d = '91' + d;
  return `https://wa.me/${d}`;
};
export const FIELD_TYPES: Record<CustomFieldDef['type'], string> = { TEXT: 'Text', NUMBER: 'Number', DATE: 'Date', SELECT: 'Dropdown', CHECKBOX: 'Yes / no', CALCULATED: 'Calculated (formula)' };
