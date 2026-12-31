import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { useMe } from './auth';

export interface WaConversation {
  id: string;
  phone: string;
  name: string | null;
  lead: { id: string; code: string; name: string; phone: string; stage: { name: string; color: string } } | null;
  assignedTo: { id: string; name: string } | null;
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastPreview: string | null;
  unread: number;
  closed: boolean;
}

export interface WaMessage {
  id: string;
  outgoing: boolean;
  kind: string;
  body: string;
  templateName: string | null;
  status: 'received' | 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'test';
  error: string | null;
  auto: string | null;
  sentBy: { name: string } | null;
  createdAt: string;
}

export interface WaThread extends WaConversation {
  messages: WaMessage[];
  windowOpen: boolean;
  windowEndsAt: string | null;
}

export interface WaTemplate {
  id: string;
  name: string;
  language: string;
  category: 'UTILITY' | 'MARKETING';
  body: string;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  reason: string | null;
  values: string[];
  automations?: { event: string; enabled: boolean }[];
}

export interface WaSettings {
  account: {
    live: boolean;
    phoneNumberId: string | null;
    wabaId: string | null;
    displayPhone: string | null;
    verifiedName: string | null;
    hasToken: boolean;
    hasSecret: boolean;
    autoCreateLeads: boolean;
    lastError: string | null;
    lastWebhookAt: string | null;
    verifyToken: string;
    webhookUrl: string;
  };
  events: { key: string; label: string; values: string[]; enabled: boolean; template: { id: string; name: string; status: string } | null; suggested?: string }[];
  templates: (Pick<WaTemplate, 'id' | 'name' | 'language' | 'status' | 'body' | 'values'>)[];
}

/** What each value name means, for people filling in a template. */
export const VALUE_LABELS: Record<string, string> = {
  name: 'Customer name',
  purpose: 'Visit purpose',
  date: 'Date',
  time: 'Time',
  staff: 'Staff member',
  company: 'Your company name',
  quote_number: 'Quote number',
  amount: 'Amount',
  capacity: 'System size',
  project: 'Project code',
};

export const TEMPLATE_STATUS: Record<WaTemplate['status'], { label: string; color: 'gray' | 'amber' | 'green' | 'red' }> = {
  draft: { label: 'Not sent to Meta', color: 'gray' },
  pending: { label: 'Waiting for Meta', color: 'amber' },
  approved: { label: 'Approved', color: 'green' },
  rejected: { label: 'Rejected', color: 'red' },
};

/** "+91 98470 12345" from "919847012345". */
export function showPhone(p: string) {
  if (/^91\d{10}$/.test(p)) return `+91 ${p.slice(2, 7)} ${p.slice(7)}`;
  return '+' + p;
}

/** Chats waiting for this person, for the menu badge. */
export function useWaUnread() {
  const { data: me } = useMe();
  const on = !!me?.modules?.includes('whatsapp');
  const { data } = useQuery({ queryKey: ['wa-unread'], queryFn: () => get<{ unread: number }>('/whatsapp/unread'), enabled: on, refetchInterval: 30_000 });
  return data?.unread ?? 0;
}
