-- AlterTable
ALTER TABLE "ar_parameters" ADD COLUMN     "payment_term_id" UUID;

-- AlterTable
ALTER TABLE "ap_parameters" ADD COLUMN     "payment_term_id" UUID;

-- CreateIndex
CREATE INDEX "ar_parameters_payment_term_id_idx" ON "ar_parameters"("payment_term_id");

-- CreateIndex
CREATE INDEX "ap_parameters_payment_term_id_idx" ON "ap_parameters"("payment_term_id");

-- AddForeignKey
ALTER TABLE "ar_parameters" ADD CONSTRAINT "ar_parameters_payment_term_id_fkey" FOREIGN KEY ("payment_term_id") REFERENCES "tax_payment_term"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_parameters" ADD CONSTRAINT "ap_parameters_payment_term_id_fkey" FOREIGN KEY ("payment_term_id") REFERENCES "tax_payment_term"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
