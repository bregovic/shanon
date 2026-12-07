-- AlterTable
ALTER TABLE "prt_template" ADD COLUMN     "language" VARCHAR(40);

-- AlterTable
ALTER TABLE "gab_subject" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ar_customer" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ap_vendor" ADD COLUMN     "doc_language" VARCHAR(40);

-- CreateTable
CREATE TABLE "tax_code_part" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "tax_code_id" UUID NOT NULL,
    "line_num" INTEGER,
    "part_code_id" UUID NOT NULL,
    "share" DECIMAL(9,6) NOT NULL,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "tax_code_part_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tax_code_part_tenant_id_company_id_idx" ON "tax_code_part"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "tax_code_part_tax_code_id_idx" ON "tax_code_part"("tax_code_id");

-- CreateIndex
CREATE INDEX "tax_code_part_part_code_id_idx" ON "tax_code_part"("part_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_code_part_tenant_id_company_id_tax_code_id_part_code_id_key" ON "tax_code_part"("tenant_id", "company_id", "tax_code_id", "part_code_id");

-- AddForeignKey
ALTER TABLE "tax_code_part" ADD CONSTRAINT "tax_code_part_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_code_part" ADD CONSTRAINT "tax_code_part_tax_code_id_fkey" FOREIGN KEY ("tax_code_id") REFERENCES "tax_code"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_code_part" ADD CONSTRAINT "tax_code_part_part_code_id_fkey" FOREIGN KEY ("part_code_id") REFERENCES "tax_code"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
