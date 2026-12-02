-- AlterTable
ALTER TABLE "hr_timesheet_line" ADD COLUMN     "by_qty" BOOLEAN NOT NULL DEFAULT false;

-- stávající řádky: v jednotkách = mají množství (u hodinových se množství nevede)
UPDATE "hr_timesheet_line" SET "by_qty" = true WHERE "qty" IS NOT NULL;
