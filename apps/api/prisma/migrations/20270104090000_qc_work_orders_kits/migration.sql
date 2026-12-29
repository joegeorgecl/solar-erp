-- AlterTable
ALTER TABLE "form_responses" ADD COLUMN     "project_id" UUID,
ADD COLUMN     "step_id" UUID;

-- CreateTable
CREATE TABLE "work_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "project_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "scope" TEXT,
    "step_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assignee_type" TEXT NOT NULL DEFAULT 'staff',
    "assigned_to_id" UUID,
    "contractor_name" TEXT,
    "contractor_phone" TEXT,
    "amount" DECIMAL(14,2),
    "start_date" DATE,
    "due_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "issued_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "completion_note" TEXT,
    "cancel_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "boq_kits" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "boq_kits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_orders_company_id_status_idx" ON "work_orders"("company_id", "status");

-- CreateIndex
CREATE INDEX "work_orders_project_id_idx" ON "work_orders"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_company_id_code_key" ON "work_orders"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "boq_kits_company_id_name_key" ON "boq_kits"("company_id", "name");

-- CreateIndex
CREATE INDEX "form_responses_company_id_project_id_idx" ON "form_responses"("company_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "form_responses_step_id_template_id_key" ON "form_responses"("step_id", "template_id");

-- AddForeignKey
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_responses" ADD CONSTRAINT "form_responses_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boq_kits" ADD CONSTRAINT "boq_kits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security (same rule as every tenant table).
GRANT SELECT, INSERT, UPDATE, DELETE ON work_orders, boq_kits TO crm_app;
ALTER TABLE work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE boq_kits ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON work_orders TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
CREATE POLICY tenant_isolation ON boq_kits TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());

-- A starter QC checklist for the companies already here, on the "qc" step of the starter workflow.
INSERT INTO form_templates (id, company_id, name, applies_to, type_keys, fields, sort_order, updated_at)
SELECT gen_random_uuid(), c.id, 'Installation QC', 'QC', ARRAY['qc']::TEXT[], '[{"key":"structure_and_panels","label":"Structure and panels","type":"HEADING"},{"key":"structure_bolts_tightened","label":"Structure bolts tightened?","type":"YES_NO","required":true},{"key":"panels_clamped_and_aligned","label":"Panels clamped and aligned?","type":"YES_NO","required":true},{"key":"panel_serial_numbers_noted","label":"Panel serial numbers noted?","type":"YES_NO"},{"key":"wiring_and_safety","label":"Wiring and safety","type":"HEADING"},{"key":"dc_cables_in_conduit_labelled","label":"DC cables in conduit, labelled?","type":"YES_NO","required":true},{"key":"acdb_dcdb_with_spd_fitted","label":"ACDB / DCDB with SPD fitted?","type":"YES_NO","required":true},{"key":"earthing_resistance","label":"Earthing resistance","type":"NUMBER","unit":"ohm","hint":"Should be under 5 ohm"},{"key":"lightning_arrester_fitted","label":"Lightning arrester fitted?","type":"YES_NO"},{"key":"commissioning","label":"Commissioning","type":"HEADING"},{"key":"inverter_serial_number","label":"Inverter serial number","type":"TEXT","required":true},{"key":"generation_at_handover","label":"Generation at handover","type":"NUMBER","unit":"kW"},{"key":"monitoring_app_set_up_for_the_customer","label":"Monitoring app set up for the customer?","type":"YES_NO"},{"key":"photos_of_the_finished_work","label":"Photos of the finished work","type":"PHOTO","required":true},{"key":"customer_signature","label":"Customer signature","type":"SIGNATURE"}]'::jsonb, 0, CURRENT_TIMESTAMP
FROM companies c;
