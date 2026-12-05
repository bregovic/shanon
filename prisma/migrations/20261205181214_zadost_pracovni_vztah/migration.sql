-- AlterTable
ALTER TABLE "int_portal_registration" ADD COLUMN     "employment_id" UUID,
ADD COLUMN     "employment_kind" VARCHAR(40),
ADD COLUMN     "employment_start" DATE,
ADD COLUMN     "pay_rate" DECIMAL(18,2),
ADD COLUMN     "rate_unit" VARCHAR(40);

-- CreateIndex
CREATE INDEX "int_portal_registration_employment_id_idx" ON "int_portal_registration"("employment_id");

-- AddForeignKey
ALTER TABLE "int_portal_registration" ADD CONSTRAINT "int_portal_registration_employment_id_fkey" FOREIGN KEY ("employment_id") REFERENCES "hr_employment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
