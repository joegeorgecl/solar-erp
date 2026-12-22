# Babu ERP — Feature Specification

Multi-company (multi-tenant) CRM + ERP for project-based businesses (sales → installation → service).
Feature reference: a walkthrough of an existing solar-installer ERP (Dec 2026). Our design, naming and branding are our own.

Architecture decision: **one shared PostgreSQL database**, every row tagged with `company_id`, isolation enforced by Row-Level Security. Option to move a large client to its own database later.

---

## 0. Platform (our side — the software owner)

- **Companies (tenants):** create company, set code, logo, address, GST, status (active / suspended).
- **Plans:** Basic / Standard / Premium. Each plan has
  - limits: user seats, leads, projects, file storage (GB), AI helper questions/month
  - feature switches: which modules and features are on
- **Usage banner** inside the client app when near a limit ("20 of 20 seats used").
- First admin user for each new company; login as company admin for support (audited).

## 1. Core (every module uses these)

- **Login:** one URL for everyone; email + password, remember me, forgot password. Email decides the company.
- **Users:** name, email, phone, roles, regions, reporting manager, active/deactivated (deactivating frees a seat).
- **Teams** and **Regions** (Country → State → District → Region → Area).
- **Access control:**
  - *Capabilities*: fine-grained permission keys, e.g. `leads.view_all`, `incentives.earnings.approve`
  - *Bundles*: groups of capabilities, e.g. "Payments workspace"
  - *Roles*: e.g. Super Admin, Managing Director, Sales Executive, Telecaller, Project Manager, Technician; a role is a set of bundles
  - *Data scope*: own / team / region / all
- **Module switcher** in the sidebar: Sales, Operations, Coordinator, Documentation, Inventory, Service, WhatsApp, HR, Tasks.
- **Global search** (Ctrl+K "Jump to anything").
- **Notifications:** in-app list (all/unread), for example order closed, items to purchase, training not started.
- **Tasks:** create a task, assign it to a user, due date; views: assigned to me, created by me, due today, upcoming, overdue, completed.
- **Custom fields:** sections and fields per company (text, number, yes/no, date, dropdown, *formula/computed*, e.g. `{lead.capacity_kw} * 4`), with sort order and active/inactive.
- **Document numbering:** patterns per document type using tokens `{TENANT} {DOCTYPE} {YYYY} {YY} {MM} {PROJECT} {SEQ:4}`, with yearly reset.
- **File storage:** uploads (photos, documents), counted against the plan limit.
- **Activity history** on every record (who changed what, when).

## 2. Sales CRM

### Sales dashboard
- KPI cards with change vs last period: total leads, calls made, visits scheduled, visits completed, orders closed, conversion %.
- Funnel metrics: lead→visit %, visit→proposal %, proposal→close %, average sales cycle (days), revenue per sales executive, referral rate.
- Conversion funnel chart; filters for date, region and user.

### Lead centre
- Views: **Table** and **Board** (kanban by stage); tabs All leads / Distribution report / Order closed.
- Stage counters at top. Default stages, editable per company: New, Follow up, RNR (rang no response), Interested, Call scheduled, Interested in site survey, Site survey scheduled, Site survey completed, Nurture, Follow up in future, Proposal shared, Negotiation, Order closed, Not feasible, Site not feasible, Lead lost.
- Quick chips: Due today, Visits pending scheduling.
- Columns: Lead ID, customer name, phone (Call / WhatsApp buttons), site, location, region, capacity, source, system type, Meta form, stage, intent (HOT/WARM/COLD), telecaller, sales executive, manager, created, last updated, latest remark, next call, visit.
- **Add lead wizard (4 steps):**
  1. Contact: name, phone with country code, source, intent
  2. Site & system: segment (residential/commercial), roof type, location (map)
  3. Energy & finance: electricity bill, subsidy, loan
  4. Assignment: team/user, remark
- Bulk: import CSV/Excel (validate, then commit), bulk assign, bulk update; duplicate check by phone.
- **Lead sources** (editable): Dealers, Door to door, Incoming call, Meta ads, National portal, Referrals, Walk-in, Website.
- **Lead assignment rules:** automatic distribution by source, Meta form, region or round-robin among users.

### Telecalling monitoring
- Tabs: Telecalling / Sales calls / Sales visits.
- Cards: pending calls, attempted, connected, qualified.
- Charts: call outcome distribution, call volume (attempted vs connected).
- Lists: newly assigned leads awaiting first contact; recent call outcomes with follow-up date and priority.

### Visit scheduling
- List and calendar views; tabs Unassigned / Assigned / Closed / All.
- Columns: schedule, customer, location, intent, telecaller, executive, status, actions.
- Visit activity types; site survey form (template-based, with photos).

### Leaderboard, targets, incentives
- **Leaderboard** for telecalling and sales; period Today / Week / Month / Year / Custom; rank, calls, connections, qualified, conversion %, tier.
- **Targets** at organisation / state / region / user level; annual, quarterly or monthly; split by segment (residential / commercial); target vs achieved.
- **Incentives:** policies per role with effective dates, scope and slabs; dashboard showing total, average per role, per-user self and team revenue.

### Quotes, proposals, approvals
- **Price books / pricing table:** products, offerings, add-ons, effective prices.
- **Quotes** linked to a lead, with a discount field; a discount above the limit needs approval.
- **Proposals:** template designer (fields, images, charts) that generates a numbered PDF; list with status (Ready / Sent / Generating / Failed), search and date range.
- **Approvals:** discount requests and order-closure documents (pending / decided).
- **Order closure checklist:** required documents and fields before a lead can become "Order closed", which then creates a project.

### Field sales (mobile app)
- Check-in and check-out of visits with GPS, day start/end with odometer, route tracking, heatmap.
- Click-to-call with call logging, WhatsApp shortcut.

## 3. Operations (project execution)

- **Dashboard:** active projects, ongoing installations, delayed projects, pending approvals; projects by stage; manual entry; export.
- **Project pipeline:** list with filters, all / completed / cancelled; CSV export.
- **Project page** (tabs: Overview, Progress & dependencies, Site record, Assignments, Issues, Documents, Materials, Payments):
  - customer and site and system details, map link, warehouse, installation type (cash or loan), loan bank
  - site survey (from sales), custom fields, financial summary, payment breakdown, BOQ, work order
  - actions: edit, hold, cancel, download, plan AMC, send ping, flag issue, update stage
- **Workflow templates:** *tracks* (e.g. Operations, Docs & finance) made of *steps* with *dependencies*. A step is locked until the steps it depends on are done, and each step has an assignee and a due date.
  Example operations track: material list prepared → confirmed → packed and dispatched → installation completion.
  Example docs and finance track: advance payment → utility feasibility → registration → material delivery payment → installation questionnaire → completion file → meter change → final payment → subsidy.
- **Resources and scheduling:** resource profiles and grades, roster, technician visit scheduler, pending or unbooked work, assignment rules.
- **Issues:** issue types, quality outcome.
- **Payments:** customer payment stages (gates) with review and approval, refunds and reversals; payouts for subcontractor claims, technician expenses, advances and earnings, each with approve/reject.
- **Expenses:** categories, claims, advances, advance policy, batches.
- **KPIs:** per role (operations manager, project manager, supervisor, technician), daily / weekly / monthly / quarterly, with KPI models and recompute.
- **Field tracking:** live map and table of field staff (active, on a visit, not started, day ended), visits count, last seen.
- **Reports:** summary, projects, per manager, installation quality, financial summary, most delayed, advance issued vs used, stage cycle time, expense summary, site summary.

## 4. Coordinator
- Dashboard: projects by stage (done and late counts), needs attention, workforce tomorrow, "plan tomorrow".
- Project planner: Operations and Docs & finance views; date, region and sort filters; availability.
- Material left on site (balance material) by region.

## 5. Documentation
- Dashboard: my cases or all cases, recent activity, log follow-up, mark seen.
- Pipeline: overdue only, include on-hold or cancelled.
- Escalation tracker; my task queue (due today, upcoming, overdue, completed).
- Settings: document catalog, checklists, documentation fields, collector roles, evidence lists.

## 6. Inventory and purchase
- Dashboard: low-stock alerts (current / minimum / reorder level), purchase order status, today's movements; quick actions to create a PO, receive stock, log a return or log an adjustment.
- **SKU master:** name, brand, category, unit, average cost, stock, minimum, reorder level, variant, status; CSV import and export; history.
- **Stock ledger:** every movement, plus returns and manual adjustments.
- **Warehouses** and **field stock** (stock held by a person), with transfers between them.
- **Purchase orders:** Draft → Pending approval → Ordered → Partially received → Received (or Rejected / Cancelled / Overdue).
- **Vendors:** directory with GSTIN lookup and blacklist.
- **Demand planning:** forecast from upcoming projects, free stock, on order, quantity to purchase, then raise a PO.
- **BOQ and dispatch:** pending packing, ready, rescheduled, in transit, delivered.
- **Deliveries:** own routes or courier; scheduled, in transit, delivered, partial, failed drop. **Delivery scheduling** by day with routes, vehicles and drivers.
- **Stock away from warehouses:** returns to check, damaged, write-offs, shortages, on the road, at sites.
- Reports: stock summary, movement, PO summary, dispatch and consumption, scrap and return; **per-project cost**.
- Settings: warehouses, assignment rules, couriers, vehicles, drivers, return reasons, serial scan lists.

## 7. AMC and service
- **AMC contracts:** active, expiring in 30 days, starts on completion, expired, cancelled. AMC packages.
- **Tickets:** raise and assign; open, unassigned, needs rescheduling, overdue, closed.
- **Complaints:** first-time vs repeat issues.
- Completed projects with or without AMC; import of older (legacy) projects.
- Settings: ticket types, issue categories, form templates.

## 8. WhatsApp
- Connect WhatsApp Business (Cloud API); health check; sending on/off.
- Shared **inbox** with queues: open, unassigned, assigned to me, my team, unread, awaiting reply, resolved.
- Templates (sync from Meta, merge fields); contacts and consent preferences (service, payment reminders, marketing).
- **Automations:** trigger (e.g. stage change) → send template.

## 9. HR and attendance
- Employees (code, department, reporting manager, joined date, region); departments.
- Daily attendance via the mobile app with GPS (geofence around work locations with a radius).
- Attendance report with Excel export by pay period; corrections or regularisation requests with approve/reject.
- Settings: work locations, holidays, weekly offs and pay period, attendance policies.

## 10. Integrations
- Meta lead ads (connect a page, sync forms, map them to lead sources).
- WhatsApp Business.
- Accounting: Zoho Books; Tally later.
- GSTIN lookup.

## 11. Later / optional
- AI helper: in-app guide, role-based training courses, "ask how to do X", certification before a user may perform a step.
- Customer portal (the customer sees their own project status and documents).
- CEO dashboard, invoice generation, SMS/email, audit trail screen.

---

## Build phases

| Phase | Scope | Result |
|---|---|---|
| 1 | Platform (companies, plans, limits) + login, users, teams, regions, roles/permissions, settings shell | You can create client companies and their users log in |
| 2 | Lead centre, sources, assignment rules, import, tasks, notifications, sales dashboard | A sellable basic CRM |
| 3 | Custom fields, price books, quotes, proposal PDFs, approvals, document numbering | Quote-to-order |
| 4 | Mobile app: visits, GPS, call logging, attendance | Field sales |
| 5 | Projects, workflow templates, payments, expenses | Operations |
| 6 | Inventory and purchase | ERP |
| 7 | AMC/service, WhatsApp, Meta, accounting, HR | Full suite |

Stack: React + TypeScript (Vite, Tailwind, shadcn/ui) · NestJS · PostgreSQL + Prisma (RLS) · Redis + BullMQ · S3-compatible storage · React Native (mobile).
