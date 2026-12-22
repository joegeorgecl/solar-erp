-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('SCHEDULED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "late_after" TEXT;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "site_lat" DOUBLE PRECISION,
ADD COLUMN     "site_lng" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "visits" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "assigned_to_id" UUID,
    "created_by_id" UUID,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "purpose" TEXT NOT NULL,
    "notes" TEXT,
    "status" "VisitStatus" NOT NULL DEFAULT 'SCHEDULED',
    "check_in_at" TIMESTAMP(3),
    "check_in_lat" DOUBLE PRECISION,
    "check_in_lng" DOUBLE PRECISION,
    "check_in_accuracy" DOUBLE PRECISION,
    "check_in_distance" INTEGER,
    "check_out_at" TIMESTAMP(3),
    "check_out_lat" DOUBLE PRECISION,
    "check_out_lng" DOUBLE PRECISION,
    "outcome" TEXT,
    "remark" TEXT,
    "photos" TEXT[],
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_days" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "in_at" TIMESTAMP(3) NOT NULL,
    "in_lat" DOUBLE PRECISION,
    "in_lng" DOUBLE PRECISION,
    "in_accuracy" DOUBLE PRECISION,
    "location_id" UUID,
    "in_distance" INTEGER,
    "late" BOOLEAN NOT NULL DEFAULT false,
    "start_odometer" INTEGER,
    "out_at" TIMESTAMP(3),
    "out_lat" DOUBLE PRECISION,
    "out_lng" DOUBLE PRECISION,
    "end_odometer" INTEGER,
    "route_km" DOUBLE PRECISION,
    "note" TEXT,

    CONSTRAINT "attendance_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_pings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "kind" TEXT NOT NULL DEFAULT 'ping',

    CONSTRAINT "location_pings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_locations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "radius" INTEGER NOT NULL DEFAULT 200,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "visits_company_id_scheduled_at_idx" ON "visits"("company_id", "scheduled_at");

-- CreateIndex
CREATE INDEX "visits_company_id_assigned_to_id_status_idx" ON "visits"("company_id", "assigned_to_id", "status");

-- CreateIndex
CREATE INDEX "visits_company_id_lead_id_idx" ON "visits"("company_id", "lead_id");

-- CreateIndex
CREATE INDEX "attendance_days_company_id_date_idx" ON "attendance_days"("company_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_days_company_id_user_id_date_key" ON "attendance_days"("company_id", "user_id", "date");

-- CreateIndex
CREATE INDEX "location_pings_company_id_user_id_at_idx" ON "location_pings"("company_id", "user_id", "at");

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "work_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_pings" ADD CONSTRAINT "location_pings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_pings" ADD CONSTRAINT "location_pings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_locations" ADD CONSTRAINT "work_locations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row-level security for the field-sales and attendance tables (same rule as every tenant table).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  visits, attendance_days, location_pings, work_locations
TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['visits','attendance_days','location_pings','work_locations']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

-- Give the built-in roles of existing companies the new permissions (see DEFAULT_ROLES).
UPDATE roles SET permissions = permissions || ARRAY['visits.manage','attendance.view_team','attendance.anywhere']
  WHERE name = 'Manager' AND NOT is_system AND NOT ('visits.manage' = ANY(permissions));
UPDATE roles SET permissions = array_append(permissions, 'attendance.anywhere')
  WHERE name = 'Sales Executive' AND NOT is_system AND NOT ('attendance.anywhere' = ANY(permissions));
