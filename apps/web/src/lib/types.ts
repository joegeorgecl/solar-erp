export interface Me {
  kind: 'user' | 'platform';
  id: string;
  name: string;
  email: string;
  company?: { id: string; name: string; code: string };
  permissions?: string[];
  modules?: string[];
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  priceMonthly: number;
  maxUsers: number;
  maxLeads: number;
  maxProjects: number;
  storageGb: number;
  modules: string[];
  active: boolean;
  sortOrder: number;
  companyCount?: number;
}

export interface ModuleInfo {
  key: string;
  name: string;
  description: string;
  enabled?: boolean;
}

export interface UsageItem {
  key: string;
  label: string;
  used: number;
  limit: number;
  hint: string;
}

export interface Usage {
  plan: { id: string; name: string; modules: string[] };
  items: UsageItem[];
  modules: ModuleInfo[];
}

export interface Ref {
  id: string;
  name: string;
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
  maxDiscount: number;
  userCount: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: 'ACTIVE' | 'DEACTIVATED';
  lastLoginAt: string | null;
  createdAt: string;
  manager: Ref | null;
  roles: (Ref & { isSystem: boolean })[];
  teams: Ref[];
  regions: Ref[];
}

export interface Team {
  id: string;
  name: string;
  leaderId: string | null;
  members: Ref[];
}

export interface Region {
  id: string;
  name: string;
  state: string | null;
  parentId: string | null;
  parent: Ref | null;
  _count: { users: number };
}

export interface Permission {
  key: string;
  label: string;
  group: string;
  module?: string;
}

export interface Company {
  id: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  gstin: string | null;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  plan: Plan;
  activeUsers?: number;
}
