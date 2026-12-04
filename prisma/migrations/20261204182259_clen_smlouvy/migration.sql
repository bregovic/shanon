-- AlterTable
ALTER TABLE "ar_agreement" ADD COLUMN     "member_id" UUID;

-- AlterTable
ALTER TABLE "ap_agreement" ADD COLUMN     "member_id" UUID;

-- CreateIndex
CREATE INDEX "ar_agreement_member_id_idx" ON "ar_agreement"("member_id");

-- CreateIndex
CREATE INDEX "ap_agreement_member_id_idx" ON "ap_agreement"("member_id");

-- AddForeignKey
ALTER TABLE "ar_agreement" ADD CONSTRAINT "ar_agreement_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_agreement" ADD CONSTRAINT "ap_agreement_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
