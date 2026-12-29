import type { Ref } from './types';

export type QuoteStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'SENT' | 'ACCEPTED' | 'DECLINED';

export interface Product {
  id: string;
  itemId?: string | null;
  name: string;
  sku: string | null;
  category: string | null;
  description: string | null;
  unit: string;
  price: number;
  taxRate: number;
  hsn: string | null;
  segment: string | null;
  systemType: string | null;
  capacityKw: number | null;
  kind: 'PANEL' | 'INVERTER' | 'BATTERY' | null;
  brand: string | null;
  active: boolean;
  listPrice: number; // from the price book in force today (or the product's own price)
  floorPrice: number | null;
}

export interface PriceBook {
  id: string;
  name: string;
  validFrom: string;
  validTo: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  itemCount: number;
  current: boolean;
}

export interface QuoteItem {
  id?: string;
  productId: string | null;
  name: string;
  description: string | null;
  hsn: string | null;
  qty: number;
  unit: string;
  unitPrice: number;
  taxRate: number;
}

export interface QuoteSummary {
  id: string;
  number: string;
  title: string | null;
  status: QuoteStatus;
  total: number;
  discountPct: number;
  approvalRequired: boolean;
  validUntil: string | null;
  createdAt: string;
  sentAt: string | null;
  lead: { id: string; code: string; name: string };
  createdBy: Ref;
}

export interface Approval {
  id: string;
  type: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  note: string | null;
  data: {
    discountPct?: number; limit?: number; total?: number; belowFloor?: { name: string; price: number; floor: number }[];
    documents?: { name: string; key: string }[]; value?: number | null; kw?: number | null; quoteNumber?: string | null;
  };
  canDecide?: boolean;
  lead: { id: string; code: string; name: string; phone: string; city: string | null } | null;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  requestedBy: Ref;
  decidedBy: Ref | null;
  quote: { id: string; number: string; total: number; discountPct: number; discountAmount: number; capacityKw: number | null; lead: { id: string; code: string; name: string } } | null;
}

export interface Quote extends Omit<QuoteSummary, 'lead' | 'createdBy'> {
  capacityKw: number | null;
  unitsPerDay: number | null;
  ksebCharges: number | null;
  subsidyAmount: number | null;
  subtotal: number;
  discountAmount: number;
  taxTotal: number;
  notes: string | null;
  terms: string | null;
  approvedAt: string | null;
  decidedAt: string | null;
  declineReason: string | null;
  items: QuoteItem[];
  lead: { id: string; code: string; name: string; phone: string; email: string | null; address: string | null; city: string | null; pincode: string | null; stage: { name: string; kind: string } };
  createdBy: Ref & { email: string; phone: string | null };
  approvedBy: Ref | null;
  approvals: Approval[];
  company: { name: string; code: string; email: string | null; phone: string | null; address: string | null; gstin: string | null; proposalSettings?: Partial<ProposalSettings> };
  myLimit: number;
  canChange: boolean; // made it, or can approve quotes
  canEdit: boolean; // canChange and not yet sent
}

export const STATUS: Record<QuoteStatus, { label: string; color: 'gray' | 'amber' | 'green' | 'red' | 'brand' }> = {
  DRAFT: { label: 'Draft', color: 'gray' },
  PENDING_APPROVAL: { label: 'Waiting for approval', color: 'amber' },
  APPROVED: { label: 'Approved', color: 'brand' },
  REJECTED: { label: 'Discount rejected', color: 'red' },
  SENT: { label: 'Sent', color: 'brand' },
  ACCEPTED: { label: 'Accepted', color: 'green' },
  DECLINED: { label: 'Declined', color: 'red' },
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Same maths as the server (apps/api/src/sales/quotes.controller.ts computeTotals). */
export function computeTotals(items: { qty: number; unitPrice: number; taxRate: number }[], discountPct: number) {
  const f = 1 - discountPct / 100;
  let subtotal = 0;
  let taxTotal = 0;
  const byRate = new Map<number, number>();
  for (const it of items) {
    const amount = r2((it.qty || 0) * (it.unitPrice || 0));
    subtotal += amount;
    const tax = r2(amount * f * ((it.taxRate || 0) / 100));
    taxTotal += tax;
    byRate.set(it.taxRate || 0, r2((byRate.get(it.taxRate || 0) ?? 0) + tax));
  }
  subtotal = r2(subtotal);
  const discountAmount = r2(subtotal * (discountPct / 100));
  taxTotal = r2(taxTotal);
  return { subtotal, discountAmount, taxTotal, total: r2(subtotal - discountAmount + taxTotal), byRate: [...byRate].filter(([rate]) => rate > 0).sort((a, b) => a[0] - b[0]) };
}

export const money = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''));
const three = (n: number) => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + two(n % 100) : '') : two(n));

/** 100104.5 → "Rupees One Lakh One Hundred Four and Fifty Paise Only" (Indian grouping). */
export function amountInWords(amount: number) {
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  const parts: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 10_000_000); n %= 10_000_000;
  const lakh = Math.floor(n / 100_000); n %= 100_000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(three(crore) + ' Crore');
  if (lakh) parts.push(two(lakh) + ' Lakh');
  if (thousand) parts.push(two(thousand) + ' Thousand');
  if (n) parts.push(three(n));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

/** Generation and cost figures shown on the proposal: units a day, month and year; cost before and after subsidy. */
export function proposalFigures(q: { total: number; unitsPerDay: number | null; ksebCharges: number | null; subsidyAmount: number | null }) {
  const day = q.unitsPerDay ?? null;
  const kseb = q.ksebCharges ?? 0;
  const before = Math.round((q.total + kseb) * 100) / 100;
  return {
    day, month: day == null ? null : Math.round(day * 30), year: day == null ? null : Math.round(day * 365),
    kseb: q.ksebCharges, subsidy: q.subsidyAmount, before, after: q.subsidyAmount ? Math.round((before - q.subsidyAmount) * 100) / 100 : null,
  };
}

/** What the printed proposal shows besides the price (Sales settings → Quotes). */
export interface ProposalSettings { intro: string; warranty: string; bank: string; showFigures: boolean; showSubsidy: boolean }
export const proposalOf = (p: Partial<ProposalSettings> | undefined): ProposalSettings => ({ intro: '', warranty: '', bank: '', showFigures: true, showSubsidy: true, ...(p ?? {}) });
