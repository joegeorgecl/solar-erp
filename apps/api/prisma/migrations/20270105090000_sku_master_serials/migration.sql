-- CreateEnum
CREATE TYPE "SerialStatus" AS ENUM ('IN_STOCK', 'DISPATCHED', 'RETURNED', 'DAMAGED', 'WRITTEN_OFF');

-- AlterTable
ALTER TABLE "items" ADD COLUMN     "barcode" TEXT,
ADD COLUMN     "gst_rate" DECIMAL(5,2),
ADD COLUMN     "min_order_qty" DECIMAL(12,3),
ADD COLUMN     "model" TEXT,
ADD COLUMN     "serial_tracked" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "item_serials" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "serial" TEXT NOT NULL,
    "status" "SerialStatus" NOT NULL DEFAULT 'IN_STOCK',
    "warehouse_id" UUID,
    "project_id" UUID,
    "po_id" UUID,
    "dispatch_id" UUID,
    "received_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_serials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "item_serials_company_id_serial_idx" ON "item_serials"("company_id", "serial");

-- CreateIndex
CREATE INDEX "item_serials_company_id_project_id_idx" ON "item_serials"("company_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "item_serials_company_id_item_id_serial_key" ON "item_serials"("company_id", "item_id", "serial");

-- AddForeignKey
ALTER TABLE "item_serials" ADD CONSTRAINT "item_serials_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_serials" ADD CONSTRAINT "item_serials_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_serials" ADD CONSTRAINT "item_serials_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_serials" ADD CONSTRAINT "item_serials_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_serials" ADD CONSTRAINT "item_serials_po_id_fkey" FOREIGN KEY ("po_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_serials" ADD CONSTRAINT "item_serials_dispatch_id_fkey" FOREIGN KEY ("dispatch_id") REFERENCES "dispatches"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security: each company sees only its own serials.
GRANT SELECT, INSERT, UPDATE, DELETE ON item_serials TO crm_app;
ALTER TABLE item_serials ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON item_serials TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id());
