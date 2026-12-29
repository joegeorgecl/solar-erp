import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export type ProjectStatus = 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';
export type Track = 'work' | 'docs';
export interface Ref { id: string; name: string }

export const TRACK_LABEL: Record<Track, string> = { work: 'Work', docs: 'Docs & finance' };
export const PROJECT_STATUS: Record<ProjectStatus, { label: string; color: 'brand' | 'amber' | 'green' | 'gray' }> = {
  ACTIVE: { label: 'Active', color: 'brand' },
  ON_HOLD: { label: 'On hold', color: 'amber' },
  COMPLETED: { label: 'Completed', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};
export const PAY_MODES: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', loan: 'Loan disbursal' };
export const CLAIM_KIND = { EXPENSE: 'Expense', ADVANCE: 'Advance', SUBCONTRACT: 'Subcontractor bill', EARNING: 'Earning' } as const;
export type ClaimKind = keyof typeof CLAIM_KIND;
export const CLAIM_CATEGORIES: Record<ClaimKind, string[]> = {
  EXPENSE: ['Travel', 'Fuel', 'Food', 'Lodging', 'Local purchase', 'Tools', 'Labour', 'Other'],
  ADVANCE: ['Site expenses', 'Travel', 'Labour', 'Other'],
  SUBCONTRACT: ['Installation', 'Civil work', 'Electrical', 'Transport', 'Other'],
  EARNING: ['Per installation', 'Per kW', 'Bonus', 'Other'],
};

export interface ProjectRow {
  id: string; code: string; name: string; phone: string; city: string | null; status: ProjectStatus; value: number; paid: number;
  capacityKw: number | null; segment: string | null; startDate: string; targetDate: string | null; createdAt: string;
  manager: Ref | null; region: Ref | null;
  progress: { done: number; total: number }; current: Record<Track, string | null>; late: number;
}

export interface Step {
  id: string; key: string; track: Track; name: string; sort: number; dependsOn: string[]; paymentKey: string | null;
  owner: Ref | null; ownerId: string | null; dueDate: string | null; plannedFor: string | null;
  status: 'PENDING' | 'DONE' | 'SKIPPED'; doneAt: string | null; doneBy: Ref | null; note: string | null; photos: string[];
  locked: boolean; late: boolean; waitingOn: string[]; canDo: boolean;
  /** QC checklists on this step: how many there are, how many are complete, any started, and whether one is required */
  checklists: { total: number; filled: number; started: number; required: boolean };
}

export interface Issue {
  id: string; type: string; title: string; details: string | null; priority: 'low' | 'normal' | 'high'; status: 'OPEN' | 'RESOLVED';
  raisedBy: Ref | null; assignedTo: Ref | null; photos: string[]; resolution: string | null; resolvedAt: string | null; createdAt: string;
}

export interface Payment {
  id: string; stageKey: string | null; refund: boolean; amount: number; mode: string; reference: string | null; receivedOn: string;
  proofKey: string | null; note: string | null; status: 'PENDING' | 'CONFIRMED' | 'REJECTED'; loggedBy: Ref | null; decidedBy: Ref | null;
  decidedAt: string | null; decisionNote: string | null; createdAt: string;
  project?: { id: string; code: string; name: string; city: string | null };
}

export interface Project {
  id: string; code: string; name: string; phone: string; email: string | null; address: string | null; city: string | null; pincode: string | null;
  regionId: string | null; region: Ref | null; siteLat: number | null; siteLng: number | null; segment: string | null; systemType: string | null;
  capacityKw: number | null; value: number; financing: 'cash' | 'loan'; loanBank: string | null; status: ProjectStatus;
  managerId: string | null; manager: Ref | null; startDate: string; targetDate: string | null; completedAt: string | null;
  holdReason: string | null; cancelReason: string | null; notes: string | null; documents: string[]; createdAt: string;
  template: Ref | null; lead: { id: string; code: string; name: string } | null;
  steps: Step[]; issues: Issue[]; payments: Payment[];
  files: { id: string; name: string; key: string; uploadedBy: Ref | null; createdAt: string }[];
  events: { id: string; text: string; createdAt: string; user: Ref | null }[];
  finance: { value: number; paid: number; balance: number; pendingConfirm: number; stages: { key: string; label: string; pct: number; amount: number; dueBy: number; paid: boolean }[] };
  can: { manage: boolean; logPayment: boolean; confirmPayment: boolean; lock: boolean };
  // Site
  state: string | null; district: string | null; locationLink: string | null; installationType: string | null; roofType: string | null;
  panelCapacityKw: number | null; floors: number | null; shadowFreeArea: number | null; ugCable: boolean | null;
  // Order closure
  consumerNumber: string | null; ksebPhone: string | null; aadhaarNumber: string | null;
  ownershipChange: boolean | null; nameChange: boolean | null; loadChange: boolean | null;
  serviceUpdates: boolean | null; paymentReminders: boolean | null;
  // Money
  loanAmount: number | null; loanStatus: LoanStatus | null; loanDisbursedOn: string | null; financialLock: boolean; financialLockedAt: string | null;
}

export type LoanStatus = 'applied' | 'sanctioned' | 'disbursed' | 'rejected';
export const LOAN_STATUS: Record<LoanStatus, string> = { applied: 'Applied', sanctioned: 'Sanctioned', disbursed: 'Disbursed', rejected: 'Rejected' };
export const INSTALLATION_TYPES = ['Rooftop', 'Ground mount', 'Elevated structure', 'Carport', 'Floating'];
export const ROOF_TYPES = ['RCC / concrete', 'Sheet / metal', 'Tile', 'Asbestos', 'Other'];
export const INDIAN_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];
export const KERALA_DISTRICTS = ['Alappuzha', 'Ernakulam', 'Idukki', 'Kannur', 'Kasaragod', 'Kollam', 'Kottayam', 'Kozhikode', 'Malappuram', 'Palakkad', 'Pathanamthitta', 'Thiruvananthapuram', 'Thrissur', 'Wayanad'];
/** Yes / No / not asked, for the optional yes-no fields. */
export const yesNo = (v: boolean | null | undefined) => (v == null ? null : v ? 'Yes' : 'No');

export interface OpsMeta {
  templates: { id: string; name: string; isDefault: boolean }[];
  users: { id: string; name: string; roles: string[] }[];
  regions: Ref[];
  steps: { key: string; name: string }[];
  issueTypes: string[];
}

export function useOpsMeta() {
  return useQuery({ queryKey: ['ops-meta'], queryFn: () => get<OpsMeta>('/ops/meta'), staleTime: 60_000 });
}

/** "2026-12-24" → "24 Dec". Dates from @db.Date columns come as midnight UTC. */
export const shortDate = (d: string | null, withYear = false) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }), timeZone: 'UTC' }) : '—';
export const dateInput = (d: string | null) => (d ? d.slice(0, 10) : '');
export const todayKey = () => new Date().toLocaleDateString('en-CA');
export const addDaysKey = (key: string, n: number) => {
  const d = new Date(key + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const rupees = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

/** Builds and downloads a CSV (opens cleanly in Excel). */
export function downloadCsv(name: string, head: string[], rows: unknown[][]) {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
