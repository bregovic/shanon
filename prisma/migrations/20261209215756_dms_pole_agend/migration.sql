-- AlterTable
ALTER TABLE "dms_document" ADD COLUMN     "counterparty" VARCHAR(120),
ADD COLUMN     "source_info" VARCHAR(2000);

-- AlterTable
ALTER TABLE "dms_document_value" ADD COLUMN     "auto_value" VARCHAR(255);

-- CreateTable
CREATE TABLE "dms_source_field" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "source_object" VARCHAR(40) NOT NULL,
    "field" VARCHAR(40) NOT NULL,
    "target" VARCHAR(40) NOT NULL DEFAULT 'info',
    "meta_code" VARCHAR(20),
    "sort_order" INTEGER,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "dms_source_field_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dms_source_field_tenant_id_company_id_idx" ON "dms_source_field"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "dms_source_field_tenant_id_company_id_source_object_field_t_key" ON "dms_source_field"("tenant_id", "company_id", "source_object", "field", "target");

-- AddForeignKey
ALTER TABLE "dms_source_field" ADD CONSTRAINT "dms_source_field_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
