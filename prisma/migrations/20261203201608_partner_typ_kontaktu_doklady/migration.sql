-- AlterTable
ALTER TABLE "ar_customer" ADD COLUMN     "doc_purpose_id" UUID;

-- AlterTable
ALTER TABLE "ap_vendor" ADD COLUMN     "doc_purpose_id" UUID;

-- CreateIndex
CREATE INDEX "ar_customer_doc_purpose_id_idx" ON "ar_customer"("doc_purpose_id");

-- CreateIndex
CREATE INDEX "ap_vendor_doc_purpose_id_idx" ON "ap_vendor"("doc_purpose_id");

-- AddForeignKey
ALTER TABLE "ar_customer" ADD CONSTRAINT "ar_customer_doc_purpose_id_fkey" FOREIGN KEY ("doc_purpose_id") REFERENCES "gab_contact_purpose"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_vendor" ADD CONSTRAINT "ap_vendor_doc_purpose_id_fkey" FOREIGN KEY ("doc_purpose_id") REFERENCES "gab_contact_purpose"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
