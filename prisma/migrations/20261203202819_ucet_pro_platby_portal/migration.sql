-- AlterTable
ALTER TABLE "ar_agreement" ADD COLUMN     "bank_account_id" UUID;

-- AlterTable
ALTER TABLE "ar_advance" ADD COLUMN     "bank_account_id" UUID;

-- AlterTable
ALTER TABLE "ap_agreement" ADD COLUMN     "bank_account_id" UUID;

-- AlterTable
ALTER TABLE "ap_advance" ADD COLUMN     "bank_account_id" UUID;

-- AlterTable
ALTER TABLE "int_portal" ADD COLUMN     "bank_account_id" UUID;

-- CreateIndex
CREATE INDEX "ar_agreement_bank_account_id_idx" ON "ar_agreement"("bank_account_id");

-- CreateIndex
CREATE INDEX "ar_advance_bank_account_id_idx" ON "ar_advance"("bank_account_id");

-- CreateIndex
CREATE INDEX "ap_agreement_bank_account_id_idx" ON "ap_agreement"("bank_account_id");

-- CreateIndex
CREATE INDEX "ap_advance_bank_account_id_idx" ON "ap_advance"("bank_account_id");

-- CreateIndex
CREATE INDEX "int_portal_bank_account_id_idx" ON "int_portal"("bank_account_id");

-- AddForeignKey
ALTER TABLE "ar_agreement" ADD CONSTRAINT "ar_agreement_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_advance" ADD CONSTRAINT "ar_advance_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_agreement" ADD CONSTRAINT "ap_agreement_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_advance" ADD CONSTRAINT "ap_advance_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_portal" ADD CONSTRAINT "int_portal_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
