-- AlterTable
ALTER TABLE "hr_activity" ADD COLUMN     "unit_id" UUID;

-- AlterTable
ALTER TABLE "hr_timesheet_line" ADD COLUMN     "qty" DECIMAL(18,4),
ADD COLUMN     "unit_id" UUID,
ALTER COLUMN "hours" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "hr_activity_unit_id_idx" ON "hr_activity"("unit_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_unit_id_idx" ON "hr_timesheet_line"("unit_id");

-- AddForeignKey
ALTER TABLE "hr_activity" ADD CONSTRAINT "hr_activity_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "inv_unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "inv_unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- dosavadní řádky: množství = hodiny
UPDATE "hr_timesheet_line" SET "qty" = "hours" WHERE "qty" IS NULL;
