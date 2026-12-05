-- AlterTable
ALTER TABLE "hr_timesheet_line" ADD COLUMN     "asset_id" UUID,
ADD COLUMN     "attendance_id" UUID;

-- CreateIndex
CREATE INDEX "hr_timesheet_line_asset_id_idx" ON "hr_timesheet_line"("asset_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_attendance_id_idx" ON "hr_timesheet_line"("attendance_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_tenant_id_company_id_attendance_id_idx" ON "hr_timesheet_line"("tenant_id", "company_id", "attendance_id");

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_attendance_id_fkey" FOREIGN KEY ("attendance_id") REFERENCES "hr_attendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
