-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "auto_close_at" TEXT,
ADD COLUMN     "full_day_hours" DECIMAL(4,2) NOT NULL DEFAULT 8,
ADD COLUMN     "half_day_hours" DECIMAL(4,2) NOT NULL DEFAULT 4,
ADD COLUMN     "proposal_settings" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "dispatch_lines" ADD COLUMN     "short_note" TEXT,
ADD COLUMN     "short_outcome" TEXT,
ADD COLUMN     "short_qty" DECIMAL(12,3);

-- AlterTable
ALTER TABLE "dispatches" ADD COLUMN     "drop_note" TEXT,
ADD COLUMN     "drop_result" TEXT,
ADD COLUMN     "route_id" UUID;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "closure_info" JSONB;

-- AlterTable
ALTER TABLE "project_steps" ADD COLUMN     "escalated_at" TIMESTAMP(3),
ADD COLUMN     "escalated_by_id" UUID,
ADD COLUMN     "escalated_to_id" UUID,
ADD COLUMN     "escalation_closed_at" TIMESTAMP(3),
ADD COLUMN     "escalation_note" TEXT;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "docs_owner_id" UUID,
ADD COLUMN     "subsidy_expected" DECIMAL(14,2),
ADD COLUMN     "subsidy_received" DECIMAL(14,2),
ADD COLUMN     "subsidy_received_on" DATE,
ADD COLUMN     "subsidy_scheme_id" UUID;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "grade" TEXT;

-- AlterTable
ALTER TABLE "warehouses" ADD COLUMN     "holder_id" UUID,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'warehouse';

-- AlterTable
ALTER TABLE "work_locations" ADD COLUMN     "address" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'office';

-- CreateTable
CREATE TABLE "doc_types" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "authority" TEXT,
    "description" TEXT,
    "retired" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doc_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_doc_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "step_id" UUID,
    "doc_type_id" UUID,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OUTSTANDING',
    "requested_from_id" UUID,
    "requested_by_id" UUID,
    "requested_at" TIMESTAMP(3),
    "due_on" DATE,
    "file_id" UUID,
    "received_at" TIMESTAMP(3),
    "received_by_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_doc_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "step_follow_ups" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "user_id" UUID,
    "note" TEXT NOT NULL,
    "next_on" DATE,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "step_follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subsidy_schemes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "slabs" JSONB NOT NULL DEFAULT '[]',
    "max_amount" DECIMAL(14,2),
    "max_kw" DECIMAL(10,3),
    "quota_period" TEXT,
    "quota_count" INTEGER,
    "step_days" JSONB NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subsidy_schemes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT,
    "capacity_kg" INTEGER,
    "owned" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "licence_no" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_routes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "region_id" UUID,
    "district" TEXT,
    "vehicle_id" UUID,
    "driver_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "field_staff" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "kind" TEXT NOT NULL,
    "region_id" UUID,
    "daily_rate" DECIMAL(10,2),
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "field_staff_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "doc_types_company_id_name_key" ON "doc_types"("company_id", "name");

-- CreateIndex
CREATE INDEX "project_doc_items_company_id_project_id_idx" ON "project_doc_items"("company_id", "project_id");

-- CreateIndex
CREATE INDEX "project_doc_items_company_id_requested_from_id_status_idx" ON "project_doc_items"("company_id", "requested_from_id", "status");

-- CreateIndex
CREATE INDEX "step_follow_ups_company_id_next_on_idx" ON "step_follow_ups"("company_id", "next_on");

-- CreateIndex
CREATE INDEX "step_follow_ups_step_id_idx" ON "step_follow_ups"("step_id");

-- CreateIndex
CREATE UNIQUE INDEX "subsidy_schemes_company_id_name_key" ON "subsidy_schemes"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_company_id_number_key" ON "vehicles"("company_id", "number");

-- CreateIndex
CREATE INDEX "delivery_routes_company_id_date_idx" ON "delivery_routes"("company_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_routes_company_id_number_key" ON "delivery_routes"("company_id", "number");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_docs_owner_id_fkey" FOREIGN KEY ("docs_owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_subsidy_scheme_id_fkey" FOREIGN KEY ("subsidy_scheme_id") REFERENCES "subsidy_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_escalated_to_id_fkey" FOREIGN KEY ("escalated_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_holder_id_fkey" FOREIGN KEY ("holder_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "delivery_routes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_types" ADD CONSTRAINT "doc_types_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doc_items" ADD CONSTRAINT "project_doc_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doc_items" ADD CONSTRAINT "project_doc_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doc_items" ADD CONSTRAINT "project_doc_items_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doc_items" ADD CONSTRAINT "project_doc_items_doc_type_id_fkey" FOREIGN KEY ("doc_type_id") REFERENCES "doc_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doc_items" ADD CONSTRAINT "project_doc_items_requested_from_id_fkey" FOREIGN KEY ("requested_from_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_doc_items" ADD CONSTRAINT "project_doc_items_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "project_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_follow_ups" ADD CONSTRAINT "step_follow_ups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_follow_ups" ADD CONSTRAINT "step_follow_ups_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_follow_ups" ADD CONSTRAINT "step_follow_ups_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_follow_ups" ADD CONSTRAINT "step_follow_ups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subsidy_schemes" ADD CONSTRAINT "subsidy_schemes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_staff" ADD CONSTRAINT "field_staff_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_staff" ADD CONSTRAINT "field_staff_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security: each company sees only its own rows.
GRANT SELECT, INSERT, UPDATE, DELETE ON doc_types TO crm_app;
ALTER TABLE doc_types ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON doc_types TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON project_doc_items TO crm_app;
ALTER TABLE project_doc_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON project_doc_items TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON step_follow_ups TO crm_app;
ALTER TABLE step_follow_ups ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON step_follow_ups TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON subsidy_schemes TO crm_app;
ALTER TABLE subsidy_schemes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subsidy_schemes TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON vehicles TO crm_app;
ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vehicles TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON drivers TO crm_app;
ALTER TABLE drivers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON drivers TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON delivery_routes TO crm_app;
ALTER TABLE delivery_routes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON delivery_routes TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON field_staff TO crm_app;
ALTER TABLE field_staff ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON field_staff TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
