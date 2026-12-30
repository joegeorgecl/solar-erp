import type { BrandEntry } from './sku-lists';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';

export interface Warehouse { id: string; code: string; name: string; address: string | null; city: string | null; isDefault: boolean; active: boolean; kind?: 'warehouse' | 'person'; holderId?: string | null; holder?: { id: string; name: string } | null }
export interface ItemRef { id: string; sku: string; name: string; brand?: string | null; model?: string | null; category?: string | null; unit: string; avgCost?: number; gstRate?: number | null; minOrderQty?: number | null; serialTracked?: boolean; status?: ItemStatus }
export type ItemStatus = 'ACTIVE' | 'INACTIVE' | 'DISCONTINUED';
export interface InvMeta {
  warehouses: Warehouse[];
  items: ItemRef[];
  vendors: { id: string; name: string; categories: string[] }[];
  projects: { id: string; code: string; name: string; city: string | null }[];
  people: { id: string; name: string }[];
  vendorTypes: string[];
  vendorGstCategories: string[];
  units: string[];
  categories: string[]; // the company's SKU category list
  brands: BrandEntry[]; // the company's SKU brand list
  usedCategories: string[]; // what items carry, list or not
  usedBrands: string[];
  poApprovalAbove: number | null;
}

export function useInvMeta() {
  return useQuery({ queryKey: ['inv-meta'], queryFn: () => get<InvMeta>('/inv/meta'), staleTime: 60_000 });
}

export type MoveType = 'RECEIPT' | 'ADJUSTMENT' | 'RETURN' | 'DAMAGED' | 'SCRAP' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'DISPATCH' | 'RESERVE' | 'UNRESERVE';
export const MOVE: Record<MoveType, { label: string; color: 'green' | 'red' | 'amber' | 'brand' | 'gray' }> = {
  RECEIPT: { label: 'Received', color: 'green' },
  ADJUSTMENT: { label: 'Adjustment', color: 'gray' },
  RETURN: { label: 'Returned', color: 'green' },
  DAMAGED: { label: 'Damaged', color: 'red' },
  SCRAP: { label: 'Written off', color: 'red' },
  TRANSFER_IN: { label: 'Transfer in', color: 'brand' },
  TRANSFER_OUT: { label: 'Transfer out', color: 'brand' },
  DISPATCH: { label: 'Dispatched', color: 'amber' },
  RESERVE: { label: 'Reserved', color: 'gray' },
  UNRESERVE: { label: 'Released', color: 'gray' },
};
/** Reserve / release and damage only shift stock between buckets; they don't change what is on the shelf. */
export const BOOK_ONLY: MoveType[] = ['RESERVE', 'UNRESERVE', 'DAMAGED', 'SCRAP'];

export type PoStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'ORDERED' | 'PARTIAL' | 'RECEIVED' | 'REJECTED' | 'CANCELLED';
export const PO_STATUS: Record<PoStatus, { label: string; color: 'green' | 'red' | 'amber' | 'brand' | 'gray' }> = {
  DRAFT: { label: 'Draft', color: 'gray' },
  PENDING_APPROVAL: { label: 'Waiting approval', color: 'amber' },
  ORDERED: { label: 'Ordered', color: 'brand' },
  PARTIAL: { label: 'Partly received', color: 'amber' },
  RECEIVED: { label: 'Received', color: 'green' },
  REJECTED: { label: 'Rejected', color: 'red' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};

export type DispatchStatus = 'PACKING' | 'READY' | 'IN_TRANSIT' | 'DELIVERED' | 'CANCELLED';
export const DISPATCH_STATUS: Record<DispatchStatus, { label: string; color: 'green' | 'red' | 'amber' | 'brand' | 'gray' }> = {
  PACKING: { label: 'Packing', color: 'gray' },
  READY: { label: 'Ready', color: 'brand' },
  IN_TRANSIT: { label: 'On the way', color: 'amber' },
  DELIVERED: { label: 'Delivered', color: 'green' },
  CANCELLED: { label: 'Cancelled', color: 'gray' },
};
export const DISPATCH_MODE: Record<string, string> = { vehicle: 'Own vehicle', courier: 'Courier', pickup: 'Customer pickup' };

export const HEALTH = { healthy: { label: 'Healthy', color: 'green' }, low: { label: 'Low', color: 'amber' }, out: { label: 'Out of stock', color: 'red' } } as const;

export interface Dispatch {
  id: string; number: string; status: DispatchStatus; mode: string; vehicle: string | null; driver: string | null; courier: string | null; trackingNo: string | null;
  scheduledOn: string | null; dispatchedAt: string | null; deliveredAt: string | null; receivedBy: string | null; proofKey: string | null; note: string | null; createdAt: string;
  projectId: string;
  project?: { id: string; code: string; name: string; city: string | null; address?: string | null; phone?: string };
  warehouse?: { name: string };
  createdBy?: { name: string } | null;
  lines: { id: string; materialId: string; qty: number; shortQty?: number | null; shortOutcome?: string | null; item: { name: string; unit: string; serialTracked?: boolean } }[];
  routeId?: string | null; dropResult?: 'delivered' | 'partial' | 'failed' | null; dropNote?: string | null;
}

/** 12.5 → "12.5", 3 → "3": quantities without trailing zeros. */
export const qty = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });

export type FlowType = 'standard' | 'direct_site' | 'structure';
export const FLOW_TYPE: Record<FlowType, { label: string; hint: string }> = {
  standard: { label: 'To the warehouse', hint: 'Goods come into the warehouse and wait for projects.' },
  direct_site: { label: 'Direct to site', hint: "The vendor delivers to the customer's site; receiving it books it straight to the project." },
  structure: { label: 'Structure purchase', hint: 'Mounting structure from a fabricator, usually made for one project.' },
};
export const VENDOR_CATEGORIES = ['Panels', 'Inverters', 'Batteries', 'Structure', 'Cables', 'Earthing & protection', 'Accessories', 'Services', 'Transport'];
