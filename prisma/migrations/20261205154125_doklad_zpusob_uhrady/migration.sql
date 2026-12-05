-- AlterTable
ALTER TABLE "int_document" ADD COLUMN     "payment_method_id" UUID;

-- CreateIndex
CREATE INDEX "int_document_payment_method_id_idx" ON "int_document"("payment_method_id");

-- AddForeignKey
ALTER TABLE "int_document" ADD CONSTRAINT "int_document_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "bank_payment_method"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
