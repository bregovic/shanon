-- AlterTable
ALTER TABLE "tax_code_part" ADD COLUMN     "account_id" UUID;

-- AlterTable
ALTER TABLE "ar_agreement" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ar_order" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ar_invoice" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ar_advance" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ap_agreement" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ap_order" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ap_invoice" ADD COLUMN     "doc_language" VARCHAR(40);

-- AlterTable
ALTER TABLE "ap_advance" ADD COLUMN     "doc_language" VARCHAR(40);

-- CreateTable
CREATE TABLE "sys_country" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" VARCHAR(2) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "name_en" VARCHAR(120),
    "doc_language" VARCHAR(40),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "sys_country_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sys_country_tenant_id_idx" ON "sys_country"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "sys_country_tenant_id_code_key" ON "sys_country"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "tax_code_part_account_id_idx" ON "tax_code_part"("account_id");

-- AddForeignKey
ALTER TABLE "tax_code_part" ADD CONSTRAINT "tax_code_part_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
