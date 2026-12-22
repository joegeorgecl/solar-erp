# Page map and business flow

Our own design for every page, grouped by module, and the order work flows
between them. Written after a read-only scan of all 63 pages of the
reference software (22 Dec 2026). Names and layouts are ours; the aim is a
correct flow, not a copy.

Status: ✅ built · 🔶 built, needs upgrade · ⬜ to build

---

## 1. The flow in one picture

```
            ┌──────────── SALES ────────────┐
 Lead in →  Call / WhatsApp → Visit + survey → Quote → Discount approval
 (form, ads,                                         │
  import)                                            ▼
                                     Order won + closure documents approved
                                                     │  (handoff)
            ┌──────────────── PROJECT (Operations) ──▼───────────────────┐
            │ Track A: Work            Track B: Docs & finance           │
            │  Material list            Advance payment                  │
            │  Confirm list             Utility / govt applications      │
            │  Pack & dispatch ◄─waits─ Material payment                 │
            │  Installation             Completion file                  │
            │  QC / commissioning ──►   Meter change, final payment,     │
            │                           subsidy                          │
            └──────────────────────────┬─────────────────────────────────┘
                 ▲ stock, PO, dispatch │ completed
            INVENTORY                  ▼
                                AMC & SERVICE (contracts, tickets, complaints)

 Across all modules: My day (phone), Field team map, Attendance, Tasks,
 Approvals, Notifications, WhatsApp inbox, Payouts to technicians.
```

Key rules found in the reference:

- A project is **created from a workflow template** when an order is won.
  Steps run in **two tracks at once** and a step can **wait on a step in the
  other track** (for example, dispatch waits for the material payment).
- Each step has an **owner, a due date and a "late" flag**; the coordinator
  plans who goes where tomorrow.
- **Inventory serves projects**: the project's bill of materials (BOQ)
  reserves stock, shortages become purchase orders, and stock is dispatched
  to the site. Leftover stock at sites is tracked until it is returned.
- **Field tracking covers all field staff** (sales, technicians, project
  staff), so it is a company-wide page, not a Sales page.
- After completion a project moves to **AMC & service**.

Our version keeps the step names in **templates the client edits**, so a
non-solar company can use the same flow with its own steps.

---

## 2. Menu by module

### Everyone (top of the menu)
| Page | What it is for | Status |
|---|---|---|
| Home | Module tiles and today's counts | ✅ |
| My day (phone) | Start/end day, today's visits and jobs, check in/out | ✅ (jobs come with Operations) |
| Tasks | My tasks, due today, overdue | ✅ |
| Notifications | Bell: assignments, approvals, decisions | ✅ (overdue reminders later) |

### Sales
| Page | What it is for | Status |
|---|---|---|
| Sales dashboard | Funnel, conversion, sales cycle | ✅ |
| Lead centre | Table + board by stage, filters, import, distribution report | ✅ |
| Lead detail | Timeline, calls, visits, quotes, custom fields | ✅ |
| Monitoring | Telecalling: pending calls, attempts, connected, qualified; same for executives' calls and visits | ✅ |
| Visits | Unassigned / upcoming / closed; calendar view | ✅ |
| Quotes / proposals | Quote editor, PDF, list | ✅ |
| Approvals | Discount and below-floor requests; order closures with documents | ✅ |
| Leaderboard | Rank telecallers and executives (calls, connections, qualified, conversion) by day/week/month/year | ✅ |
| Targets | Target vs achieved: company, state, region, person; year/quarter/month; by segment | ✅ (no state level yet) |
| Incentives | Monthly incentive per person from slab policies; self and team revenue | ✅ |
| *Settings:* stages, sources, assignment rules, custom fields | | ✅ |
| *Settings:* price book | Dated versions; per item: segment, type, capacity (kW), list / floor price | ✅ (no separate base price) |
| *Settings:* target setup, incentive policies | | ✅ |
| *Settings:* survey form templates | | ⬜ |

### Field & people (shared by Sales, Operations and HR)
| Page | What it is for | Status |
|---|---|---|
| Field team | Live map + list of **all** field staff, routes, region filter, CSV | 🔶 move out of Sales |
| Attendance | Daily view, register, export | ✅ (daily view by status, pay-period report, day by day) |
| Corrections | Staff ask to fix a missed check-in; manager approves | ✅ (missed day, field duty, missed check-out, wrong times; asked from My day) |
| *Settings:* work locations, late mark | | ✅ |
| *Settings:* holidays, weekly offs, pay period | | ✅ |
| *Settings:* route tracking (who is tracked), attendance policies (hours per group, photo at check-in, auto-close) | | ⬜ later |

### Operations (projects)
| Page | What it is for | Status |
|---|---|---|
| Operations dashboard | Active, ongoing, delayed projects; pending approvals | ✅ |
| Project pipeline | All projects by step; filters; CSV | ✅ |
| Project detail | Tabs: overview, progress (two tracks), site record, team, issues, documents, materials, payments | ✅ (Materials tab when Inventory is on) |
| Planner (coordinator) | Who goes where tomorrow; workforce availability; steps needing attention | ✅ (no skill grades yet) |
| Customer payments | Payments logged by staff, waiting for accounts to confirm | ✅ |
| Team & KPI | Project managers, technicians: on-time steps, active / completed jobs | ✅ (a report tab) |
| Payouts & claims | Subcontractor claims, technician expenses, advances, earnings → approval | ✅ |
| Reports | Pipeline, most delayed, advances issued vs used, quality | ✅ (quality later) |
| *Settings:* workflow templates, document checklist | | ✅ |
| *Settings:* steps that tick themselves on material events (list saved / confirmed, all dispatched / delivered) | | ✅ |
| *Settings:* BOQ / work-order / QC templates | | ⬜ (a BOQ starts from the accepted quote's stock items; saved BOQ templates later) |

### Inventory & purchase (separate module)
| Page | What it is for | Status |
|---|---|---|
| Inventory dashboard | Low stock, open POs, today's movements | ✅ |
| Items (SKU master) | Item, brand, category, unit, average cost, min / reorder level | ✅ (item page: stock per warehouse, held for projects, movements) |
| Stock ledger | Every movement in/out, manual adjustment, returns | ✅ (adjust with cost for opening stock; transfer between warehouses) |
| Demand planning | Forecast from projects vs free stock vs on order → to purchase | ✅ (Raise PO pre-fills the order) |
| Purchase orders | Draft → approval → ordered → received (partial) | ✅ (approval above a limit, never by the raiser; close short) |
| Vendors | Supplier directory | ✅ |
| BOQ & dispatch | Pack materials for each project, ready / in transit / delivered | ✅ (BOQ = project Materials tab; can't leave before the gate step, e.g. material payment) |
| Deliveries | Delivery routes and courier, failed drops | ⬜ (dispatch records vehicle / courier, tracking, proof; routes later) |
| Stock away | Stock with staff, at sites, damaged, returns to check | ✅ (stock with staff later) |
| Project cost | Material cost per project | ✅ (plus approved expenses and subcontractor bills) |
| Reports | Stock summary, movement, purchase, consumption, scrap | ✅ |
| *Settings:* warehouses, PO approval limit | | ✅ |
| *Settings:* field stock, couriers, vehicles, drivers, return reasons, serial numbers | | ⬜ |

### AMC & service
| Page | What it is for | Status |
|---|---|---|
| Completed projects | AMC active / expiring / none | ✅ (with "Add AMC"; also a Service tab on every project) |
| AMC contracts | Packages, start on completion, renewals | ✅ (visit plan per contract; visits raised as tickets a set number of days before due; cancel) |
| Tickets | Planned service visits: open, unassigned, overdue | ✅ (assign with a date, start, "can't make it", close with notes and photos, reopen; visits in My day) |
| Complaints | Customer complaints, repeat issues | ✅ (repeat window in AMC settings; shows who sold the system) |

### HR
| Page | What it is for | Status |
|---|---|---|
| Employees & departments | Code, department, manager, joining date | ✅ |
| Attendance, corrections | Shared with "Field & people" (shown under HR when the plan has it) | ✅ |

### WhatsApp & integrations
| Page | What it is for | Status |
|---|---|---|
| WhatsApp inbox | Conversations by queue, unassigned, overdue, linked to lead/project | ⬜ |
| Templates, automations, contacts | | ⬜ |
| Meta lead ads, accounting export | | ⬜ |

---

## 3. Corrected build order

| Phase | Scope | Result |
|---|---|---|
| 1–4 | Platform, Sales CRM, quotes, field sales | ✅ done |
| 4.1 | Move Field team out of Sales into "Field & people"; notifications bell | ✅ done |
| 5 | Price book upgrade, leaderboard, targets, incentives, monitoring page, visit calendar, order-closure approval | ✅ done |
| 6 | Workflow templates, projects with two tracks, planner, customer payments, payouts & claims, ops KPI and reports, technician jobs in My day | ✅ done |
| 7 | Items, warehouses, ledger, BOQ, demand planning, POs, vendors, dispatch & delivery, stock away, project cost | ✅ done |
| 8 | AMC contracts, tickets, complaints, AMC settings (packages, ticket types, issue categories, rules) | ✅ done (AMC visit forms left for later) |
| 9 | Employees, departments, corrections, holidays, weekly offs, pay period, daily view, pay-period report | ✅ done (attendance policies and route-tracking settings left for later) |
| 10 | WhatsApp inbox and automations, Meta lead ads, accounting | Integrations |
