-- DropIndex
DROP INDEX "hr_timesheet_tenant_id_company_id_employee_id_period_key";

-- výkaz bez data (nemělo by být) dostane den založení
UPDATE "hr_timesheet" SET "period" = "created_at"::date WHERE "period" IS NULL;

-- AlterTable
ALTER TABLE "hr_timesheet" ADD COLUMN     "name" VARCHAR(120),
ADD COLUMN     "period_to" DATE,
ADD COLUMN     "status" VARCHAR(40) NOT NULL DEFAULT 'open',
ALTER COLUMN "period" SET NOT NULL;

-- AlterTable
ALTER TABLE "hr_timesheet_line" ALTER COLUMN "contract_id" DROP NOT NULL;

-- dosavadní výkazy (zaměstnanec × měsíc) = období celý měsíc, otevřené
UPDATE "hr_timesheet" SET "period_to" = (date_trunc('month', "period") + interval '1 month - 1 day')::date WHERE "period_to" IS NULL;
