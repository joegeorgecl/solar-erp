# Solar ERP

Multi-company CRM / ERP. One app, one database; each client company only ever sees its own data.

- `apps/api`: backend (NestJS + Prisma + PostgreSQL)
- `apps/web`: website (React + Vite + Tailwind)
- `docs/FEATURE_SPEC.md`: full feature list and build phases

## Run it on your computer

Needs Node.js 20 or newer. No PostgreSQL install needed for development.

```powershell
npm install
npm run db          # start the development database (port 5433)
npm run migrate     # create or update tables
npm run seed        # demo plans, companies and logins
npm run dev:api     # backend on http://localhost:3000/api   (own terminal)
npm run dev:web     # website on http://localhost:5173       (own terminal)
```

Stop the database with `npm run db -- stop`.

### Demo logins (password `Demo@1234`)

| Email | What you see |
|---|---|
| owner@babuerp.local | Platform panel: client companies and plans |
| admin@sunrise.local | Sunrise Solar, Premium plan (all modules) |
| admin@green.local | Green Energy, Basic plan (Sales only) |

These are for development only. Change or remove them before going live.

## How the multi-company design works

- Every company table has a `company_id` column.
- The backend uses two database logins:
  - **owner** (`DATABASE_URL`): migrations, login lookup and the platform panel
  - **crm_app** (`APP_DATABASE_URL`): everything a company user does
- `crm_app` is subject to PostgreSQL **row-level security**. Each request sets `app.company_id`, and the database only returns that company's rows. Even a coding mistake can't show one company's data to another.
- Plans set limits (users, leads, projects, storage) and which modules are switched on. The user limit is enforced when adding or reactivating users.

## Phase status

- [x] Phase 1: platform (companies, plans), login, users, teams, regions, roles & permissions, plan limits, activity log
- [ ] Phase 2: Sales CRM (leads, stages, sources, assignment, import, tasks, dashboard)

## Before going live

- Set a strong `JWT_SECRET` and change the `crm_app` database password (`ALTER ROLE crm_app PASSWORD '…'`).
- Use a real PostgreSQL server (e.g. Docker on a VPS) instead of `npm run db`.
- Serve over HTTPS.
