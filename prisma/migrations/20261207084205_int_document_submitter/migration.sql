-- AlterTable
ALTER TABLE "int_document" ADD COLUMN     "submitter_id" VARCHAR(36);

-- CreateIndex
CREATE INDEX "int_document_tenant_id_company_id_submitter_id_idx" ON "int_document"("tenant_id", "company_id", "submitter_id");

-- Odesílatel u dřívějších dokladů z aplikace Portál: účtenky k proplacení nesou kartu zaměstnance
UPDATE "int_document" SET "submitter_id" = "employee_id"::text WHERE "source" = 'app' AND "employee_id" IS NOT NULL AND "submitter_id" IS NULL;
