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
  { key: 'attendance.settings', label: 'Manage work locations, holidays, weekly offs, pay period and attendance rules', group: 'Attendance' },
  { key: 'attendance.approve', label: 'Approve attendance corrections of the people whose attendance you see', group: 'Attendance' },
  { key: 'tasks.assign', label: 'Give tasks to other people', group: 'Organisation' },

  // Operations (Phase 6). Anyone can work the project steps given to them and claim their own expenses.
  { key: 'projects.view_all', label: 'See all projects (otherwise only those you manage or have steps in)', group: 'Operations', module: 'operations' },
  { key: 'projects.manage', label: 'Create projects, assign and plan steps, hold or cancel', group: 'Operations', module: 'operations' },
  { key: 'ops.settings', label: 'Manage workflow templates', group: 'Operations', module: 'operations' },
  { key: 'ops.reports', label: 'See the operations dashboard, team KPIs and reports', group: 'Operations', module: 'operations' },
  { key: 'payments.log', label: 'Log customer payments', group: 'Payments & claims', module: 'operations' },
  { key: 'payments.confirm', label: 'Confirm or reject customer payments (accounts)', group: 'Payments & claims', module: 'operations' },
  { key: 'claims.approve', label: 'Approve expense claims, advances and payouts', group: 'Payments & claims', module: 'operations' },
  { key: 'claims.pay', label: 'Mark approved claims as paid (accounts)', group: 'Payments & claims', module: 'operations' },
  { key: 'claims.raise_for_others', label: 'Record subcontractor bills and earnings for others', group: 'Payments & claims', module: 'operations' },
  { key: 'staff.manage', label: 'Keep the field staff directory (helpers, crews who do not log in) and staff grades', group: 'Operations', module: 'operations' },

  // Inventory (Phase 7)
  { key: 'inventory.view', label: 'See items, stock, the ledger and inventory reports', group: 'Inventory', module: 'inventory' },
  { key: 'items.manage', label: 'Add and edit items and vendors', group: 'Inventory', module: 'inventory' },
  { key: 'stock.adjust', label: 'Adjust and transfer stock, check returns, write off damaged stock', group: 'Inventory', module: 'inventory' },
  { key: 'boq.manage', label: "Edit and confirm a project's material list (reserves stock)", group: 'Inventory', module: 'inventory' },
  { key: 'dispatch.manage', label: 'Pack and dispatch material to sites', group: 'Inventory', module: 'inventory' },
  { key: 'po.create', label: 'Create purchase orders', group: 'Purchase', module: 'inventory' },
  { key: 'po.approve', label: 'Approve purchase orders above the limit', group: 'Purchase', module: 'inventory' },
  { key: 'po.receive', label: 'Receive goods against purchase orders', group: 'Purchase', module: 'inventory' },
  { key: 'inventory.settings', label: 'Manage warehouses and purchase rules', group: 'Inventory', module: 'inventory' },
  { key: 'delivery.manage', label: 'Plan delivery routes; manage vehicles and drivers', group: 'Inventory', module: 'inventory' },

  // Documentation: KSEB, MNRE, bank and subsidy paperwork. Anyone can work the paperwork steps given to them.
  { key: 'docs.view_all', label: 'See every documentation case (otherwise only those you work on)', group: 'Documentation', module: 'documentation' },
  { key: 'docs.manage', label: 'Assign cases, collect documents for anyone, close escalations, set subsidy on projects', group: 'Documentation', module: 'documentation' },
  { key: 'docs.settings', label: 'Manage the document catalog and subsidy schemes', group: 'Documentation', module: 'documentation' },

  // AMC & service (Phase 8). Anyone can work the tickets given to them.
  { key: 'amc.view', label: 'See AMC contracts, all tickets and complaints', group: 'AMC & service', module: 'amc' },
  { key: 'amc.manage', label: 'Add, renew and cancel AMCs; manage packages, ticket types and service rules', group: 'AMC & service', module: 'amc' },
  { key: 'tickets.raise', label: 'Raise service tickets and log complaints', group: 'AMC & service', module: 'amc' },
  { key: 'tickets.assign', label: 'Assign, reschedule, cancel and reopen tickets', group: 'AMC & service', module: 'amc' },

  // WhatsApp. Everyone with the module sees and answers the chats given to them or to their leads.
  { key: 'whatsapp.view_all', label: 'See and answer every WhatsApp chat, and hand chats out', group: 'WhatsApp', module: 'whatsapp' },
  { key: 'whatsapp.settings', label: 'Connect the WhatsApp number; manage templates and automatic messages', group: 'WhatsApp', module: 'whatsapp' },

  // HR (Phase 9). Attendance itself is in the Attendance group above and comes with Sales or HR.
  { key: 'employees.manage', label: 'Edit employee codes, departments, reporting managers and joining dates', group: 'HR', module: 'hr' },
];

export const ALL_PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

/** Operations roles; also added to existing companies by the Phase 6 migration (keep the two in step). */
export const OPS_ROLES: { name: string; description: string; permissions: string[] }[] = [
  { name: 'Project Manager', description: 'Runs projects from order to completion', permissions: ['users.view', 'projects.view_all', 'projects.manage', 'ops.reports', 'payments.log', 'claims.approve', 'claims.raise_for_others', 'tasks.assign', 'attendance.view_team', 'attendance.approve', 'attendance.anywhere', 'inventory.view', 'boq.manage', 'amc.view', 'tickets.raise'] },
  { name: 'Technician', description: 'Does the site work given to them', permissions: ['attendance.anywhere'] },
  { name: 'Accounts', description: 'Confirms payments and pays claims', permissions: ['projects.view_all', 'payments.log', 'payments.confirm', 'claims.pay', 'ops.reports'] },
];

/** Inventory roles; also added by the Phase 7 migration (keep the two in step). */
export const INVENTORY_ROLES: { name: string; description: string; permissions: string[] }[] = [
  { name: 'Store Keeper', description: 'Runs the warehouse: receipts, dispatches, returns', permissions: ['inventory.view', 'items.manage', 'stock.adjust', 'boq.manage', 'dispatch.manage', 'po.receive', 'attendance.anywhere'] },
  { name: 'Purchase Officer', description: 'Buys material and looks after vendors', permissions: ['inventory.view', 'items.manage', 'po.create'] },
];

/** AMC & service roles; also added by the Phase 8 migration (keep the two in step). */
export const SERVICE_ROLES: { name: string; description: string; permissions: string[] }[] = [
  { name: 'Service Manager', description: 'Runs AMCs, service visits and complaints', permissions: ['users.view', 'amc.view', 'amc.manage', 'tickets.raise', 'tickets.assign', 'attendance.view_team', 'attendance.approve', 'attendance.anywhere'] },
  { name: 'Service Desk', description: 'Takes customer calls and logs complaints', permissions: ['amc.view', 'tickets.raise'] },
];

/** Documentation roles; also added by the documentation migration (keep the two in step). */
export const DOCS_ROLES: { name: string; description: string; permissions: string[] }[] = [
  { name: 'Documentation Manager', description: 'Runs KSEB, MNRE, bank and subsidy paperwork', permissions: ['users.view', 'docs.view_all', 'docs.manage', 'docs.settings', 'tasks.assign'] },
  { name: 'Documentation Officer', description: 'Collects documents and files applications', permissions: ['docs.view_all'] },
];

/** HR roles; also added by the Phase 9 migration (keep the two in step). */
export const HR_ROLES: { name: string; description: string; permissions: string[] }[] = [
  { name: 'HR Manager', description: 'Keeps employee records, attendance rules and corrections', permissions: ['users.view', 'employees.manage', 'attendance.view_all', 'attendance.approve', 'attendance.settings'] },
];

// Roles every new company starts with. Admin is a system role and always has every permission.
export const DEFAULT_ROLES: { name: string; description: string; permissions: string[]; isSystem?: boolean; maxDiscount?: number }[] = [
  { name: 'Admin', description: 'Full access to everything', permissions: ALL_PERMISSION_KEYS, isSystem: true },
  {
    name: 'Manager',
    description: 'Sees the whole team and assigns work',
    permissions: ['users.view', 'leads.view_team', 'leads.create', 'leads.edit', 'leads.assign', 'leads.import', 'sales.dashboard', 'tasks.assign', 'quotes.create', 'quotes.approve', 'orders.approve', 'targets.manage', 'visits.manage', 'attendance.view_team', 'attendance.approve', 'attendance.anywhere', 'whatsapp.view_all'],
    maxDiscount: 10,
  },
  { name: 'Sales Executive', description: 'Works own leads and visits', permissions: ['leads.view_own', 'leads.create', 'leads.edit', 'quotes.create', 'attendance.anywhere'], maxDiscount: 5 },
  { name: 'Telecaller', description: 'Calls and qualifies assigned leads', permissions: ['leads.view_own', 'leads.create', 'leads.edit'] },
  ...OPS_ROLES,
  ...INVENTORY_ROLES,
  ...SERVICE_ROLES,
  ...HR_ROLES,
  ...DOCS_ROLES,
];
