import type { CustomFieldDef } from './sales';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export type DocItemStatus = 'OUTSTANDING' | 'REQUESTED' | 'RECEIVED' | 'NOT_NEEDED';
export const DOC_ITEM_STATUS: Record<DocItemStatus, { label: string; color: 'gray' | 'amber' | 'green' | 'brand' }> = {
  OUTSTANDING: { label: 'Outstanding', color: 'gray' },
  REQUESTED: { label: 'Requested', color: 'amber' },
  RECEIVED: { label: 'Collected', color: 'green' },
  NOT_NEEDED: { label: 'Not needed', color: 'brand' },
};

type Person = { id: string; name: string };
type ProjectRef = { id: string; code: string; name: string; city: string | null; status?: string };

export interface DocsMeta {
  docTypes: { id: string; name: string; authority: string | null }[];
  schemes: { id: string; name: string }[];
  users: Person[];
  can: { manage: boolean; settings: boolean; viewAll: boolean };
  fields: CustomFieldDef[]; // the company's own case fields
}
export const useDocsMeta = () => useQuery({ queryKey: ['docs-meta'], queryFn: () => get<DocsMeta>('/docs/meta'), staleTime: 60_000 });

export interface CaseRow {
  id: string; code: string; name: string; city: string | null; district: string | null; status: string; capacityKw: number | null; consumerNumber: string | null; startDate: string | null;
  docsOwner: Person | null; scheme: { id: string; name: string } | null; subsidyExpected: number | null; subsidyReceived: number | null;
  steps: number; done: number;
  current: { id: string; key: string; name: string; dueDate: string | null; owner: Person | null; locked: boolean; overdue: boolean } | null;
  escalated: boolean;
  docs: { outstanding: number; requested: number; received: number };
}
export interface CaseList { items: CaseRow[]; stages: { key: string; name: string }[]; can: DocsMeta['can'] }

export interface DocItem {
  id: string; name: string; status: DocItemStatus; stepId: string | null; docTypeId: string | null; note: string | null;
  requestedFrom: Person | null; requestedBy: string | null; requestedAt: string | null; dueOn: string | null;
  receivedAt: string | null; receivedBy: string | null; file: { id: string; name: string; key: string } | null; docType: { authority: string | null } | null;
}
export interface CaseStep {
  id: string; key: string; name: string; status: 'PENDING' | 'DONE' | 'SKIPPED'; dueDate: string | null; doneAt: string | null; doneBy: Person | null; note: string | null; owner: Person | null;
  locked: boolean; overdue: boolean; waitingOn: string[];
  escalation: { at: string; note: string | null; by: string | null; to: Person | null; closedAt: string | null } | null;
  items: DocItem[];
  followUps: { id: string; note: string; nextOn: string | null; done: boolean; createdAt: string; user: Person | null }[];
  canWork: boolean;
  paidBy: string | null; // a payment step: the payment stage that ticks it
}
export interface CaseDetail {
  project: {
    id: string; code: string; name: string; phone: string; email: string | null; address: string | null; city: string | null; district: string | null; state: string | null; status: string;
    capacityKw: number | null; systemType: string | null; consumerNumber: string | null; ksebPhone: string | null; startDate: string | null; targetDate: string | null;
    financing: string; loanBank: string | null; loanStatus: string | null;
    subsidySchemeId: string | null; subsidyExpected: number | null; subsidyReceived: number | null; subsidyReceivedOn: string | null;
    docsOwner: Person | null; manager: Person | null; docFields: Record<string, string | number | boolean>;
  };
  scheme: { id: string; name: string; calculated: number } | null;
  steps: CaseStep[];
  otherItems: DocItem[];
  work: { name: string; status: string; doneAt: string | null }[];
  files: { id: string; name: string; key: string; createdAt: string }[];
  events: { id: string; text: string; createdAt: string; user: Person | null }[];
  can: DocsMeta['can'] & { work: boolean };
}

type QueueStep = { id: string; name: string; dueDate: string | null; project: ProjectRef; locked: boolean; escalated: boolean };
export interface Queue {
  overdue: QueueStep[]; today: QueueStep[]; upcoming: QueueStep[];
  completed: { id: string; name: string; doneAt: string; project: ProjectRef }[];
  followUps: { id: string; note: string; nextOn: string | null; step: { id: string; name: string }; project: ProjectRef; due: boolean }[];
  requests: { id: string; name: string; dueOn: string | null; note: string | null; step: { name: string } | null; project: ProjectRef; overdue: boolean }[];
}

export interface Escalation {
  stepId: string; step: string; status: string; project: ProjectRef; owner: Person | null; to: Person | null; by: string | null;
  note: string | null; at: string; closedAt: string | null; days: number; canClose: boolean;
}

export interface DocType { id: string; name: string; authority: string | null; description: string | null; retired: boolean; used: number; steps: string[] }

export interface Slab { uptoKw: number; perKw: number }
export interface Scheme {
  id: string; name: string; description: string | null; slabs: Slab[]; maxAmount: number | null; maxKw: number | null;
  quotaPeriod: 'month' | 'quarter' | 'year' | null; quotaCount: number | null; stepDays: Record<string, number>; active: boolean;
  quota: { used: number | null; limit: number | null; full: boolean; from: string | null; to: string | null };
  projects: number; expected: number | null; received: number | null;
}
export const QUOTA_PERIOD = { month: 'a month', quarter: 'a quarter', year: 'a financial year' } as const;

/** Same rule as the server (docs/subsidy.ts): each band pays its rate for the kW in it, capped. */
export function subsidyFor(s: Pick<Scheme, 'slabs' | 'maxAmount' | 'maxKw'>, kw: number) {
  if (!(kw > 0)) return 0;
  const cap = s.maxKw ? Math.min(kw, s.maxKw) : kw;
  let from = 0;
  let total = 0;
  for (const b of s.slabs) {
    if (cap <= from) break;
    total += (Math.min(cap, b.uptoKw) - from) * b.perKw;
    from = b.uptoKw;
  }
  return Math.round(s.maxAmount ? Math.min(total, s.maxAmount) : total);
}
