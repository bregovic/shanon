-- AlterTable
ALTER TABLE "int_document" ADD COLUMN     "file_hash" VARCHAR(64);

-- CreateIndex
CREATE INDEX "int_document_tenant_id_company_id_file_hash_idx" ON "int_document"("tenant_id", "company_id", "file_hash");

-- CreateIndex
CREATE INDEX "int_document_tenant_id_company_id_amount_gross_idx" ON "int_document"("tenant_id", "company_id", "amount_gross");
