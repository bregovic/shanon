-- AlterTable
ALTER TABLE "int_connection" ADD COLUMN     "crm_map_id" UUID;

-- AlterTable
ALTER TABLE "qa_dev_report" ADD COLUMN     "answer" TEXT,
ADD COLUMN     "answer_done" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "int_crm_filter" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "attribute" VARCHAR(100) NOT NULL,
    "op" VARCHAR(40) NOT NULL DEFAULT 'eq',
    "value" VARCHAR(200),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_crm_filter_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_crm_filter_tenant_id_company_id_idx" ON "int_crm_filter"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "int_crm_filter_connection_id_idx" ON "int_crm_filter"("connection_id");

-- CreateIndex
CREATE INDEX "int_connection_crm_map_id_idx" ON "int_connection"("crm_map_id");

-- AddForeignKey
ALTER TABLE "int_connection" ADD CONSTRAINT "int_connection_crm_map_id_fkey" FOREIGN KEY ("crm_map_id") REFERENCES "int_import_map"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_crm_filter" ADD CONSTRAINT "int_crm_filter_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_crm_filter" ADD CONSTRAINT "int_crm_filter_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "int_connection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
