-- CreateEnum
CREATE TYPE "AmcStatus" AS ENUM ('PLANNED', 'ACTIVE', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'SCHEDULED', 'IN_PROGRESS', 'RESCHEDULE', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "repeat_complaint_days" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "visit_lead_days" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "service_types" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "in_package" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "service_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "amc_packages" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "term_months" INTEGER NOT NULL,
    "price" DECIMAL(14,2),
    "visits" JSONB NOT NULL DEFAULT '{}',
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "amc_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "amc_contracts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "project_id" UUID NOT NULL,
    "package_id" UUID,
    "package_name" TEXT NOT NULL,
    "term_months" INTEGER NOT NULL,
    "price" DECIMAL(14,2),
    "visits" JSONB NOT NULL DEFAULT '{}',
    "status" "AmcStatus" NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "notes" TEXT,
    "renewed_from_id" UUID,
    "cancel_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "amc_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "amc_visits" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "type_key" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "of" INTEGER NOT NULL,
    "due_date" DATE NOT NULL,
    "skipped" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "amc_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_tickets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "project_id" UUID NOT NULL,
    "contract_id" UUID,
    "visit_id" UUID,
    "is_complaint" BOOLEAN NOT NULL DEFAULT false,
    "is_repeat" BOOLEAN NOT NULL DEFAULT false,
    "repeat_of_id" UUID,
    "type_key" TEXT NOT NULL,
    "issue_key" TEXT,
    "priority" "TicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "source" TEXT NOT NULL DEFAULT 'office',
    "summary" TEXT NOT NULL,
    "details" TEXT,
    "caller_name" TEXT,
    "caller_phone" TEXT,
    "files" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "due_date" DATE,
    "scheduled_for" DATE,
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "assigned_to_id" UUID,
    "created_by_id" UUID,
    "reschedule_note" TEXT,
    "resolution" TEXT,
    "close_files" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "closed_at" TIMESTAMP(3),
    "closed_by_id" UUID,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_events" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "user_id" UUID,
    "text" TEXT NOT NULL,
    "is_note" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_types_company_id_kind_key_key" ON "service_types"("company_id", "kind", "key");

-- CreateIndex
CREATE UNIQUE INDEX "amc_packages_company_id_name_key" ON "amc_packages"("company_id", "name");

-- CreateIndex
CREATE INDEX "amc_contracts_company_id_status_idx" ON "amc_contracts"("company_id", "status");

-- CreateIndex
CREATE INDEX "amc_contracts_project_id_idx" ON "amc_contracts"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "amc_contracts_company_id_code_key" ON "amc_contracts"("company_id", "code");

-- CreateIndex
CREATE INDEX "amc_visits_company_id_due_date_idx" ON "amc_visits"("company_id", "due_date");

-- CreateIndex
CREATE INDEX "amc_visits_contract_id_idx" ON "amc_visits"("contract_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_tickets_visit_id_key" ON "service_tickets"("visit_id");

-- CreateIndex
CREATE INDEX "service_tickets_company_id_status_idx" ON "service_tickets"("company_id", "status");

-- CreateIndex
CREATE INDEX "service_tickets_project_id_idx" ON "service_tickets"("project_id");

-- CreateIndex
CREATE INDEX "service_tickets_assigned_to_id_status_idx" ON "service_tickets"("assigned_to_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "service_tickets_company_id_code_key" ON "service_tickets"("company_id", "code");

-- CreateIndex
CREATE INDEX "ticket_events_ticket_id_idx" ON "ticket_events"("ticket_id");

-- AddForeignKey
ALTER TABLE "service_types" ADD CONSTRAINT "service_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_packages" ADD CONSTRAINT "amc_packages_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "amc_packages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "amc_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "amc_contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "amc_visits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_tickets" ADD CONSTRAINT "service_tickets_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "service_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security for the new tables (same rule as every tenant table).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  service_types, amc_packages, amc_contracts, amc_visits, service_tickets, ticket_events
TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_types','amc_packages','amc_contracts','amc_visits','service_tickets','ticket_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

-- Existing companies get the service roles (see SERVICE_ROLES in src/common/permissions.ts);
-- project managers may see after-sales work and raise tickets for their sites.
INSERT INTO roles (id, company_id, name, description, permissions)
SELECT gen_random_uuid(), c.id, r.name, r.description, r.permissions
FROM companies c
CROSS JOIN (VALUES
  ('Service Manager', 'Runs AMCs, service visits and complaints',
    ARRAY['users.view','amc.view','amc.manage','tickets.raise','tickets.assign','attendance.view_team','attendance.anywhere']),
  ('Service Desk', 'Takes customer calls and logs complaints', ARRAY['amc.view','tickets.raise'])
) AS r(name, description, permissions)
ON CONFLICT (company_id, name) DO NOTHING;

UPDATE roles SET permissions = permissions || ARRAY['amc.view','tickets.raise']
WHERE name = 'Project Manager' AND NOT ('amc.view' = ANY(permissions));
