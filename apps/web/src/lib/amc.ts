import { useQuery } from '@tanstack/react-query';
import { get } from './api';

type Color = 'green' | 'red' | 'amber' | 'brand' | 'gray';

export interface ServiceType { id: string; kind: 'type' | 'issue'; key: string; name: string; inPackage: boolean; active: boolean; tickets?: number }
export interface AmcPackage { id: string; name: string; termMonths: number; price: number | null; visits: Record<string, number>; description: string | null; active: boolean; _count?: { contracts: number } }
export interface AmcMeta {
  types: ServiceType[];
  issues: ServiceType[];
  packages: AmcPackage[];
  users: { id: string; name: string }[];
  rules: { repeatComplaintDays: number; visitLeadDays: number };
  can: { view: boolean; manage: boolean; raise: boolean; assign: boolean };
}

export function useAmcMeta() {
  return useQuery({ queryKey: ['amc-meta'], queryFn: () => get<AmcMeta>('/amc/meta'), staleTime: 60_000 });
}

/** Name of a ticket type or issue category by key (keys of switched-off entries still resolve). */
export const nameOf = (list: ServiceType[] | undefined, key: string | null | undefined) => (key ? list?.find((t) => t.key === key)?.name ?? key : '—');

export type TicketStatus = 'OPEN' | 'SCHEDULED' | 'IN_PROGRESS' | 'RESCHEDULE' | 'CLOSED' | 'CANCELLED';
export const TICKET_STATUS: Record<TicketStatus, { label: string; color: Color }> = {
  OPEN: { label: 'Not assigned', color: 'gray' },
  SCHEDULED: { label: 'Scheduled', color: 'brand' },
  IN_PROGRESS: { label: 'In progress', color: 'amber' },
  RESCHEDULE: { label: 'Needs a new date', color: 'red' },
  CLOSED: { label: 'Closed', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};
export const OPEN_STATUSES: TicketStatus[] = ['OPEN', 'SCHEDULED', 'IN_PROGRESS', 'RESCHEDULE'];

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export const PRIORITY: Record<Priority, { label: string; color: Color }> = {
  URGENT: { label: 'Urgent', color: 'red' },
  HIGH: { label: 'High', color: 'amber' },
  MEDIUM: { label: 'Medium', color: 'gray' },
  LOW: { label: 'Low', color: 'gray' },
};
export const SOURCE: Record<string, string> = { office: 'Office', call: 'Inbound call', amc: 'AMC visit' };

export type AmcStatus = 'PLANNED' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
export const AMC_STATUS: Record<AmcStatus, { label: string; color: Color }> = {
  PLANNED: { label: 'Starts on completion', color: 'gray' },
  ACTIVE: { label: 'Active', color: 'green' },
  EXPIRED: { label: 'Expired', color: 'red' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};

export const SITE_STATE: Record<string, { label: string; color: Color }> = {
  active: { label: 'AMC active', color: 'green' },
  expiring: { label: 'Expiring soon', color: 'amber' },
  expired: { label: 'AMC expired', color: 'red' },
  none: { label: 'No AMC', color: 'gray' },
};

export interface SiteRef { id: string; code: string; name: string; phone: string; city: string | null; status: string; amcs: { code: string; status: AmcStatus; endDate: string | null }[] }

export interface TicketRow {
  id: string; code: string; summary: string; status: TicketStatus; priority: Priority; typeKey: string; issueKey: string | null; source: string;
  isComplaint: boolean; isRepeat: boolean; dueDate: string | null; scheduledFor: string | null; createdAt: string; closedAt: string | null; overdue: boolean;
  project: { id: string; code: string; name: string; city: string | null; phone: string; salesExec: string | null };
  assignedTo: { id: string; name: string } | null; contract: { code: string } | null; rescheduleNote: string | null;
}

/** Visits as "4 Cleaning · 2 Preventive maintenance". */
export const visitsText = (visits: Record<string, number>, types: ServiceType[] | undefined) =>
  Object.entries(visits).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${nameOf(types, k)}`).join(' · ') || 'No visits';

export const termText = (m: number) => (m % 12 === 0 ? `${m / 12} year${m > 12 ? 's' : ''}` : `${m} month${m > 1 ? 's' : ''}`);
