-- AlterTable
ALTER TABLE "stock_moves" ADD COLUMN     "receipt_id" UUID;

-- CreateTable
CREATE TABLE "stock_receipts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "vendor_id" UUID,
    "source" TEXT NOT NULL,
    "reference" TEXT,
    "received_on" DATE NOT NULL,
    "note" TEXT,
    "user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_receipts_company_id_received_on_idx" ON "stock_receipts"("company_id", "received_on");

-- CreateIndex
CREATE UNIQUE INDEX "stock_receipts_company_id_code_key" ON "stock_receipts"("company_id", "code");

-- AddForeignKey
ALTER TABLE "stock_moves" ADD CONSTRAINT "stock_moves_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "stock_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security: each company sees only its own receipts.
GRANT SELECT, INSERT, UPDATE, DELETE ON stock_receipts TO crm_app;
ALTER TABLE stock_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_receipts TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
