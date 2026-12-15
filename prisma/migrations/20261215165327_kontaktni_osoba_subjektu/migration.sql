-- AlterTable
ALTER TABLE "gab_subject" ADD COLUMN     "contact_id" UUID;

-- CreateIndex
CREATE INDEX "gab_subject_contact_id_idx" ON "gab_subject"("contact_id");

-- AddForeignKey
ALTER TABLE "gab_subject" ADD CONSTRAINT "gab_subject_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
