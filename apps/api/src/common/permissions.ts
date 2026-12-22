// Catalog of modules and permissions. Plans switch modules on/off; roles hold permissions.
// Add new keys here as modules are built; the Roles screen reads this list.

export const MODULES = [
  { key: 'sales', name: 'Sales', description: 'Leads, telecalling, visits, targets' },
  { key: 'operations', name: 'Operations', description: 'Projects and field work' },
  { key: 'coordinator', name: 'Coordinator', description: 'Project planning' },
  { key: 'documentation', name: 'Documentation', description: 'Cases and escalations' },
  { key: 'inventory', name: 'Inventory', description: 'Stores and purchase' },
  { key: 'amc', name: 'AMC & Service', description: 'Contracts, tickets, complaints' },
  { key: 'whatsapp', name: 'WhatsApp', description: 'Customer conversations' },
  { key: 'hr', name: 'HR & Attendance', description: 'Employees and attendance' },
] as const;

export type ModuleKey = (typeof MODULES)[number]['key'];

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
  module?: ModuleKey; // only offered when the company's plan includes this module
}

export const PERMISSIONS: PermissionDef[] = [
  // Organisation
  { key: 'company.manage', label: 'Edit organisation details', group: 'Organisation' },
  { key: 'users.view', label: 'View users', group: 'Organisation' },
  { key: 'users.manage', label: 'Add, edit and deactivate users', group: 'Organisation' },
  { key: 'roles.manage', label: 'Manage roles and permissions', group: 'Organisation' },
  { key: 'teams.manage', label: 'Manage teams', group: 'Organisation' },
  { key: 'regions.manage', label: 'Manage regions', group: 'Organisation' },
  { key: 'audit.view', label: 'View activity log', group: 'Organisation' },

  // Sales (Phase 2)
  { key: 'leads.view_own', label: 'View own leads', group: 'Sales', module: 'sales' },
  { key: 'leads.view_team', label: "View team's leads", group: 'Sales', module: 'sales' },
  { key: 'leads.view_all', label: 'View all leads', group: 'Sales', module: 'sales' },
  { key: 'leads.create', label: 'Create leads', group: 'Sales', module: 'sales' },
  { key: 'leads.edit', label: 'Edit leads', group: 'Sales', module: 'sales' },
  { key: 'leads.assign', label: 'Assign and bulk-assign leads', group: 'Sales', module: 'sales' },
  { key: 'leads.import', label: 'Import leads', group: 'Sales', module: 'sales' },
  { key: 'leads.delete', label: 'Delete leads', group: 'Sales', module: 'sales' },
  { key: 'sales.dashboard', label: 'View sales dashboard', group: 'Sales', module: 'sales' },
  { key: 'sales.settings', label: 'Manage sources, stages and assignment rules', group: 'Sales', module: 'sales' },
  // Quote-to-order (Phase 3)
  { key: 'quotes.create', label: 'Create and send quotes', group: 'Sales', module: 'sales' },
  { key: 'quotes.approve', label: 'Approve discounts (no discount limit)', group: 'Sales', module: 'sales' },
  { key: 'products.manage', label: 'Manage the price book', group: 'Sales', module: 'sales' },
  { key: 'orders.approve', label: 'Approve order closures', group: 'Sales', module: 'sales' },
  // Performance (Phase 5)
  { key: 'targets.manage', label: "Set targets and see everyone's progress", group: 'Targets & incentives', module: 'sales' },
  { key: 'incentives.view_all', label: "See everyone's incentives", group: 'Targets & incentives', module: 'sales' },
  { key: 'incentives.manage', label: 'Manage incentive policies', group: 'Targets & incentives', module: 'sales' },
  // Field sales (Phase 4)
  { key: 'visits.manage', label: 'Schedule and assign visits for anyone', group: 'Field sales', module: 'sales' },
  { key: 'attendance.anywhere', label: 'Start the day away from a work location (field staff)', group: 'Attendance' },
  { key: 'attendance.view_team', label: "See team's attendance and live location", group: 'Attendance' },
  { key: 'attendance.view_all', label: "See everyone's attendance and live location", group: 'Attendance' },
  { key: 'attendance.settings', label: 'Manage work locations and attendance rules', group: 'Attendance' },
  { key: 'tasks.assign', label: 'Give tasks to other people', group: 'Organisation' },
];

export const ALL_PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

// Roles every new company starts with. Admin is a system role and always has every permission.
export const DEFAULT_ROLES: { name: string; description: string; permissions: string[]; isSystem?: boolean; maxDiscount?: number }[] = [
  { name: 'Admin', description: 'Full access to everything', permissions: ALL_PERMISSION_KEYS, isSystem: true },
  {
    name: 'Manager',
    description: 'Sees the whole team and assigns work',
    permissions: ['users.view', 'leads.view_team', 'leads.create', 'leads.edit', 'leads.assign', 'leads.import', 'sales.dashboard', 'tasks.assign', 'quotes.create', 'quotes.approve', 'orders.approve', 'targets.manage', 'visits.manage', 'attendance.view_team', 'attendance.anywhere'],
    maxDiscount: 10,
  },
  { name: 'Sales Executive', description: 'Works own leads and visits', permissions: ['leads.view_own', 'leads.create', 'leads.edit', 'quotes.create', 'attendance.anywhere'], maxDiscount: 5 },
  { name: 'Telecaller', description: 'Calls and qualifies assigned leads', permissions: ['leads.view_own', 'leads.create', 'leads.edit'] },
];
