-- AlterTable
ALTER TABLE "hr_employee" ADD COLUMN     "subject_id" UUID;

-- CreateIndex
CREATE INDEX "hr_employee_subject_id_idx" ON "hr_employee"("subject_id");

-- AddForeignKey
ALTER TABLE "hr_employee" ADD CONSTRAINT "hr_employee_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
