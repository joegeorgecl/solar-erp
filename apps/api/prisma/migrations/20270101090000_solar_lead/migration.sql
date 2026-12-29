-- Solar lead details: the system the customer wants, billing, a document checklist and calculated fields.

-- AlterEnum
ALTER TYPE "CustomFieldType" ADD VALUE 'CALCULATED';

-- AlterTable
ALTER TABLE "companies" ADD COLUMN "closure_docs_optional" TEXT[] DEFAULT ARRAY[]::TEXT[];
-- Before this, the documents were only required when closure approval was on.
UPDATE "companies" SET "closure_docs_optional" = "closure_docs" WHERE NOT "closure_approval";

ALTER TABLE "custom_fields" ADD COLUMN "formula" TEXT,
ADD COLUMN "group" TEXT;

ALTER TABLE "products" ADD COLUMN "kind" TEXT,
ADD COLUMN "brand" TEXT;

ALTER TABLE "leads" ADD COLUMN "capacity_kw" DECIMAL(10,3),
ADD COLUMN "system_type" TEXT,
ADD COLUMN "roof_type" TEXT,
ADD COLUMN "monthly_bill" INTEGER,
ADD COLUMN "monthly_units" INTEGER,
ADD COLUMN "subsidy" TEXT,
ADD COLUMN "loan_needed" BOOLEAN,
ADD COLUMN "panel_product_id" UUID,
ADD COLUMN "inverter_product_id" UUID,
ADD COLUMN "gst_category" TEXT,
ADD COLUMN "gstin" TEXT,
ADD COLUMN "customer_code" TEXT;

-- CreateTable
CREATE TABLE "lead_documents" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "file_name" TEXT,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lead_documents_lead_id_name_key" ON "lead_documents"("lead_id", "name");
CREATE INDEX "lead_documents_company_id_lead_id_idx" ON "lead_documents"("company_id", "lead_id");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_panel_product_id_fkey" FOREIGN KEY ("panel_product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "leads" ADD CONSTRAINT "leads_inverter_product_id_fkey" FOREIGN KEY ("inverter_product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "lead_documents" ADD CONSTRAINT "lead_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lead_documents" ADD CONSTRAINT "lead_documents_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lead_documents" ADD CONSTRAINT "lead_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Row-level security (same rule as every tenant table).
GRANT SELECT, INSERT, UPDATE, DELETE ON lead_documents TO crm_app;
ALTER TABLE lead_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON lead_documents TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
