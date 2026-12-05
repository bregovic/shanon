-- AlterTable
ALTER TABLE "hr_employment_terms" ADD COLUMN     "account_id" UUID,
ADD COLUMN     "asset_id" UUID,
ADD COLUMN     "pay_rate" DECIMAL(18,2),
ADD COLUMN     "planned" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rate_unit" VARCHAR(40) DEFAULT 'day';

-- AlterTable
ALTER TABLE "hr_attendance" ADD COLUMN     "asset_id" UUID;

-- AlterTable
ALTER TABLE "hr_attendance_period" ADD COLUMN     "settled_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "hr_employment_terms_asset_id_idx" ON "hr_employment_terms"("asset_id");

-- CreateIndex
CREATE INDEX "hr_employment_terms_account_id_idx" ON "hr_employment_terms"("account_id");

-- CreateIndex
CREATE INDEX "hr_attendance_asset_id_idx" ON "hr_attendance"("asset_id");

-- AddForeignKey
ALTER TABLE "hr_employment_terms" ADD CONSTRAINT "hr_employment_terms_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_employment_terms" ADD CONSTRAINT "hr_employment_terms_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
