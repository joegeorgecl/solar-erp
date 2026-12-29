-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "district" TEXT,
ADD COLUMN     "manager_id" UUID,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "telecaller_id" UUID;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "aadhaar_number" TEXT,
ADD COLUMN     "consumer_number" TEXT,
ADD COLUMN     "district" TEXT,
ADD COLUMN     "financial_lock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "financial_locked_at" TIMESTAMP(3),
ADD COLUMN     "floors" INTEGER,
ADD COLUMN     "installation_type" TEXT,
ADD COLUMN     "kseb_phone" TEXT,
ADD COLUMN     "load_change" BOOLEAN,
ADD COLUMN     "loan_amount" DECIMAL(14,2),
ADD COLUMN     "loan_disbursed_on" DATE,
ADD COLUMN     "loan_status" TEXT,
ADD COLUMN     "location_link" TEXT,
ADD COLUMN     "name_change" BOOLEAN,
ADD COLUMN     "ownership_change" BOOLEAN,
ADD COLUMN     "panel_capacity_kw" DECIMAL(10,3),
ADD COLUMN     "payment_reminders" BOOLEAN,
ADD COLUMN     "roof_type" TEXT,
ADD COLUMN     "service_updates" BOOLEAN,
ADD COLUMN     "shadow_free_area" INTEGER,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "ug_cable" BOOLEAN;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "flow_type" TEXT NOT NULL DEFAULT 'standard',
ADD COLUMN     "project_id" UUID;

-- AlterTable
ALTER TABLE "quotes" ADD COLUMN     "kseb_charges" DECIMAL(14,2),
ADD COLUMN     "subsidy_amount" DECIMAL(14,2),
ADD COLUMN     "units_per_day" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "project_id" UUID;

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "blacklist_reason" TEXT,
ADD COLUMN     "blacklisted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "city" TEXT,
ADD COLUMN     "company_type" TEXT,
ADD COLUMN     "gst_category" TEXT,
ADD COLUMN     "pan" TEXT,
ADD COLUMN     "rating" INTEGER,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "tds_category" TEXT;

-- CreateIndex
CREATE INDEX "leads_company_id_telecaller_id_idx" ON "leads"("company_id", "telecaller_id");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_telecaller_id_fkey" FOREIGN KEY ("telecaller_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_manager_id_fkey" FOREIGN KEY ("manager_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Fill the new project fields from the lead they came from.
UPDATE projects p SET consumer_number = l.consumer_number, roof_type = l.roof_type
FROM leads l WHERE p.lead_id = l.id AND p.consumer_number IS NULL AND p.roof_type IS NULL;
