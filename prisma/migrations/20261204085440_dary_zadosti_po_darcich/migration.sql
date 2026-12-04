-- Žádosti o dar nově = dárce × rok (údaje z webu v xdar_web_request). Dřívější žádosti a importy byly jen
-- zkušební (TEST); nový tvar vyžaduje dárce a rok, proto se smažou.
DELETE FROM "xdar_request_payment";
DELETE FROM "xdar_import_line";
DELETE FROM "xdar_import_batch";
DELETE FROM "xdar_request";

-- DropIndex
DROP INDEX "xdar_request_tenant_id_company_id_external_id_key";

-- AlterTable
ALTER TABLE "xdar_parameters" ADD COLUMN     "confirmation_text" TEXT,
ADD COLUMN     "issue_place" VARCHAR(60),
ADD COLUMN     "signer_name" VARCHAR(120),
ADD COLUMN     "signer_role" VARCHAR(120);

-- AlterTable
ALTER TABLE "xdar_request" DROP COLUMN "bank_account",
DROP COLUMN "birth_date",
DROP COLUMN "city",
DROP COLUMN "country",
DROP COLUMN "currency",
DROP COLUMN "doc_type",
DROP COLUMN "email",
DROP COLUMN "expected_amount",
DROP COLUMN "external_id",
DROP COLUMN "first_name",
DROP COLUMN "frequency",
DROP COLUMN "gift_date",
DROP COLUMN "kind",
DROP COLUMN "last_name",
DROP COLUMN "months",
DROP COLUMN "person_type",
DROP COLUMN "reg_no",
DROP COLUMN "requested_at",
DROP COLUMN "row_hash",
DROP COLUMN "show_amount",
DROP COLUMN "show_in_report",
DROP COLUMN "show_on_web",
DROP COLUMN "source",
DROP COLUMN "street",
DROP COLUMN "vs",
DROP COLUMN "zip",
ADD COLUMN     "donor_address" VARCHAR(250),
ADD COLUMN     "donor_birth_date" DATE,
ADD COLUMN     "donor_reg_no" VARCHAR(12),
ADD COLUMN     "emailed_at" TIMESTAMP(3),
ADD COLUMN     "emailed_to" VARCHAR(254),
ADD COLUMN     "issue_date" DATE,
ADD COLUMN     "year" INTEGER NOT NULL,
ALTER COLUMN "donor_name" DROP NOT NULL,
ALTER COLUMN "period_from" SET NOT NULL,
ALTER COLUMN "period_to" SET NOT NULL,
ALTER COLUMN "customer_id" SET NOT NULL;

-- AlterTable
ALTER TABLE "xdar_import_line" ADD COLUMN     "customer_id" UUID,
ADD COLUMN     "donor" VARCHAR(1000),
ADD COLUMN     "web_request_id" UUID;

-- CreateTable
CREATE TABLE "xdar_web_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "external_id" VARCHAR(80),
    "source" VARCHAR(200),
    "requested_at" DATE,
    "doc_type" VARCHAR(80),
    "kind" VARCHAR(40),
    "person_type" VARCHAR(40),
    "first_name" VARCHAR(60),
    "last_name" VARCHAR(60),
    "donor_name" VARCHAR(120) NOT NULL,
    "birth_date" DATE,
    "reg_no" VARCHAR(12),
    "street" VARCHAR(120),
    "city" VARCHAR(80),
    "zip" VARCHAR(10),
    "country" VARCHAR(2),
    "email" VARCHAR(254),
    "bank_account" VARCHAR(60),
    "vs" VARCHAR(10),
    "period_from" DATE,
    "period_to" DATE,
    "gift_date" DATE,
    "expected_amount" DECIMAL(18,2),
    "currency" VARCHAR(3),
    "frequency" VARCHAR(40),
    "months" INTEGER,
    "show_on_web" BOOLEAN NOT NULL DEFAULT false,
    "show_in_report" BOOLEAN NOT NULL DEFAULT false,
    "show_amount" BOOLEAN NOT NULL DEFAULT false,
    "customer_id" UUID,
    "request_id" UUID,
    "message" VARCHAR(500),
    "row_hash" VARCHAR(64),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_web_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xdar_donor_key" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "vs" VARCHAR(10) NOT NULL,
    "customer_id" UUID NOT NULL,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_donor_key_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "xdar_web_request_tenant_id_company_id_idx" ON "xdar_web_request"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_web_request_customer_id_idx" ON "xdar_web_request"("customer_id");

-- CreateIndex
CREATE INDEX "xdar_web_request_request_id_idx" ON "xdar_web_request"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "xdar_web_request_tenant_id_company_id_external_id_key" ON "xdar_web_request"("tenant_id", "company_id", "external_id");

-- CreateIndex
CREATE INDEX "xdar_donor_key_tenant_id_company_id_idx" ON "xdar_donor_key"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_donor_key_customer_id_idx" ON "xdar_donor_key"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "xdar_donor_key_tenant_id_company_id_vs_key" ON "xdar_donor_key"("tenant_id", "company_id", "vs");

-- CreateIndex
CREATE INDEX "xdar_request_tenant_id_company_id_customer_id_year_idx" ON "xdar_request"("tenant_id", "company_id", "customer_id", "year");

-- CreateIndex
CREATE INDEX "xdar_import_line_web_request_id_idx" ON "xdar_import_line"("web_request_id");

-- CreateIndex
CREATE INDEX "xdar_import_line_customer_id_idx" ON "xdar_import_line"("customer_id");

-- AddForeignKey
ALTER TABLE "xdar_web_request" ADD CONSTRAINT "xdar_web_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_web_request" ADD CONSTRAINT "xdar_web_request_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_web_request" ADD CONSTRAINT "xdar_web_request_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "xdar_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_donor_key" ADD CONSTRAINT "xdar_donor_key_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_donor_key" ADD CONSTRAINT "xdar_donor_key_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_import_line" ADD CONSTRAINT "xdar_import_line_web_request_id_fkey" FOREIGN KEY ("web_request_id") REFERENCES "xdar_web_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_import_line" ADD CONSTRAINT "xdar_import_line_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
