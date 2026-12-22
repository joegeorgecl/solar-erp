-- CreateEnum
CREATE TYPE "CorrectionKind" AS ENUM ('MISSED_DAY', 'FIELD_DUTY', 'MISSED_OUT', 'WRONG_TIMES');

-- CreateEnum
CREATE TYPE "CorrectionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "attendance_days" ADD COLUMN     "field_duty" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "regularized" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "pay_period_start" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "weekly_offs" INTEGER[] DEFAULT ARRAY[0]::INTEGER[];

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "department_id" UUID,
ADD COLUMN     "employee_code" TEXT,
ADD COLUMN     "joined_on" DATE;

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_corrections" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "kind" "CorrectionKind" NOT NULL,
    "in_time" TEXT,
    "out_time" TEXT,
    "recorded_in" TIMESTAMP(3),
    "recorded_out" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "status" "CorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "departments_company_id_name_key" ON "departments"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "holidays_company_id_date_key" ON "holidays"("company_id", "date");

-- CreateIndex
CREATE INDEX "attendance_corrections_company_id_status_idx" ON "attendance_corrections"("company_id", "status");

-- CreateIndex
CREATE INDEX "attendance_corrections_user_id_date_idx" ON "attendance_corrections"("user_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "users_company_id_employee_code_key" ON "users"("company_id", "employee_code");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- Row-level security for the new tables (same rule as every tenant table).
GRANT SELECT, INSERT, UPDATE, DELETE ON departments, holidays, attendance_corrections TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['departments','holidays','attendance_corrections']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO crm_app USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

-- Existing companies get the HR role (see HR_ROLES in src/common/permissions.ts);
-- anyone who already sees their team's attendance may now approve its corrections.
INSERT INTO roles (id, company_id, name, description, permissions)
SELECT gen_random_uuid(), c.id, 'HR Manager', 'Keeps employee records, attendance rules and corrections',
  ARRAY['users.view','employees.manage','attendance.view_all','attendance.approve','attendance.settings']
FROM companies c
ON CONFLICT (company_id, name) DO NOTHING;

UPDATE roles SET permissions = permissions || ARRAY['attendance.approve']
WHERE ('attendance.view_team' = ANY(permissions) OR 'attendance.view_all' = ANY(permissions))
  AND NOT ('attendance.approve' = ANY(permissions)) AND NOT is_system;
