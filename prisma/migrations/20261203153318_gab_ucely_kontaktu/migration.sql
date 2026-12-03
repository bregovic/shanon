-- AlterTable
ALTER TABLE "gab_contact" ADD COLUMN     "contact_purpose_id" UUID;

-- CreateTable
CREATE TABLE "gab_contact_purpose" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "for_invoices" BOOLEAN NOT NULL DEFAULT false,
    "for_orders" BOOLEAN NOT NULL DEFAULT false,
    "for_reminders" BOOLEAN NOT NULL DEFAULT false,
    "for_receipts" BOOLEAN NOT NULL DEFAULT false,
    "dat_source_id" VARCHAR(36),
    "dat_local" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_contact_purpose_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_contact_purpose_tenant_id_company_id_idx" ON "gab_contact_purpose"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_contact_purpose_tenant_id_company_id_code_key" ON "gab_contact_purpose"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "gab_contact_contact_purpose_id_idx" ON "gab_contact"("contact_purpose_id");

-- AddForeignKey
ALTER TABLE "gab_contact_purpose" ADD CONSTRAINT "gab_contact_purpose_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_contact" ADD CONSTRAINT "gab_contact_contact_purpose_id_fkey" FOREIGN KEY ("contact_purpose_id") REFERENCES "gab_contact_purpose"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
