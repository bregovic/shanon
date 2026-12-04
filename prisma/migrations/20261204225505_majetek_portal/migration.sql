-- AlterTable
ALTER TABLE "int_document" ADD COLUMN     "fa_asset_id" UUID;

-- CreateTable
CREATE TABLE "fa_asset_vendor" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "note" VARCHAR(255),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_asset_vendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_work_report" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "report_num" VARCHAR(20) NOT NULL,
    "asset_id" UUID NOT NULL,
    "vendor_id" UUID,
    "date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" VARCHAR(255) NOT NULL,
    "hours" DECIMAL(18,4),
    "material" TEXT,
    "amount" DECIMAL(18,2),
    "sender_name" VARCHAR(120),
    "status" VARCHAR(40) NOT NULL DEFAULT 'submitted',
    "decided_by" VARCHAR(36),
    "decision" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_work_report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fa_asset_vendor_tenant_id_company_id_idx" ON "fa_asset_vendor"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_asset_vendor_asset_id_idx" ON "fa_asset_vendor"("asset_id");

-- CreateIndex
CREATE INDEX "fa_asset_vendor_vendor_id_idx" ON "fa_asset_vendor"("vendor_id");

-- CreateIndex
CREATE INDEX "fa_asset_vendor_tenant_id_company_id_vendor_id_idx" ON "fa_asset_vendor"("tenant_id", "company_id", "vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_asset_vendor_tenant_id_company_id_asset_id_vendor_id_key" ON "fa_asset_vendor"("tenant_id", "company_id", "asset_id", "vendor_id");

-- CreateIndex
CREATE INDEX "fa_work_report_tenant_id_company_id_idx" ON "fa_work_report"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_work_report_asset_id_idx" ON "fa_work_report"("asset_id");

-- CreateIndex
CREATE INDEX "fa_work_report_vendor_id_idx" ON "fa_work_report"("vendor_id");

-- CreateIndex
CREATE INDEX "fa_work_report_tenant_id_company_id_asset_id_date_idx" ON "fa_work_report"("tenant_id", "company_id", "asset_id", "date");

-- CreateIndex
CREATE INDEX "fa_work_report_tenant_id_company_id_vendor_id_idx" ON "fa_work_report"("tenant_id", "company_id", "vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_work_report_tenant_id_company_id_report_num_key" ON "fa_work_report"("tenant_id", "company_id", "report_num");

-- CreateIndex
CREATE INDEX "int_document_fa_asset_id_idx" ON "int_document"("fa_asset_id");

-- AddForeignKey
ALTER TABLE "int_document" ADD CONSTRAINT "int_document_fa_asset_id_fkey" FOREIGN KEY ("fa_asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_vendor" ADD CONSTRAINT "fa_asset_vendor_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_vendor" ADD CONSTRAINT "fa_asset_vendor_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_vendor" ADD CONSTRAINT "fa_asset_vendor_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "ap_vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_work_report" ADD CONSTRAINT "fa_work_report_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_work_report" ADD CONSTRAINT "fa_work_report_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_work_report" ADD CONSTRAINT "fa_work_report_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "ap_vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
