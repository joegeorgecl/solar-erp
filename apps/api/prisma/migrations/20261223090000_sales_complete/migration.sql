-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "lead_id" UUID;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "closure_approval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "closure_docs" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "closure_pending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "won_kw" DECIMAL(10,3);

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "capacity_kw" DECIMAL(10,3),
ADD COLUMN     "segment" TEXT,
ADD COLUMN     "system_type" TEXT;

-- AlterTable
ALTER TABLE "quote_items" ADD COLUMN     "capacity_kw" DECIMAL(10,3),
ADD COLUMN     "floor_price" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "quotes" ADD COLUMN     "capacity_kw" DECIMAL(10,3);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_books" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "price_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_book_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "price_book_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "list_price" DECIMAL(14,2) NOT NULL,
    "floor_price" DECIMAL(14,2),

    CONSTRAINT "price_book_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_targets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "metric" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "ref_key" TEXT NOT NULL DEFAULT '',
    "segment" TEXT NOT NULL DEFAULT '',
    "month" TEXT NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentive_policies" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role_id" UUID NOT NULL,
    "segment" TEXT,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "basis" TEXT NOT NULL DEFAULT 'self',
    "mode" TEXT NOT NULL DEFAULT 'marginal',
    "slabs" JSONB NOT NULL DEFAULT '[]',
    "per_kw" DECIMAL(10,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incentive_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "price_book_items_price_book_id_product_id_key" ON "price_book_items"("price_book_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_targets_company_id_metric_scope_ref_key_segment_month_key" ON "sales_targets"("company_id", "metric", "scope", "ref_key", "segment", "month");

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_book_items" ADD CONSTRAINT "price_book_items_price_book_id_fkey" FOREIGN KEY ("price_book_id") REFERENCES "price_books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_book_items" ADD CONSTRAINT "price_book_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_policies" ADD CONSTRAINT "incentive_policies_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incentive_policies" ADD CONSTRAINT "incentive_policies_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security for the new tables (same rule as every tenant table).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  notifications, price_books, price_book_items, sales_targets, incentive_policies
TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notifications','price_books','price_book_items','sales_targets','incentive_policies']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

-- Existing companies: the price each product already has becomes the first price book, active from today.
-- Timestamps are written as UTC, like Prisma does, so later versions made the same day sort after this one.
INSERT INTO price_books (id, company_id, name, valid_from, status, created_at, updated_at)
SELECT gen_random_uuid(), c.id, 'Standard prices', CURRENT_DATE, 'ACTIVE', now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'
FROM companies c WHERE EXISTS (SELECT 1 FROM products p WHERE p.company_id = c.id);
INSERT INTO price_book_items (id, company_id, price_book_id, product_id, list_price)
SELECT gen_random_uuid(), p.company_id, b.id, p.id, p.price
FROM products p JOIN price_books b ON b.company_id = p.company_id;


-- Give the built-in Manager role the new approval and target permissions (see DEFAULT_ROLES).
UPDATE roles SET permissions = permissions || ARRAY['orders.approve','targets.manage']
  WHERE name = 'Manager' AND NOT is_system AND NOT ('orders.approve' = ANY(permissions));
