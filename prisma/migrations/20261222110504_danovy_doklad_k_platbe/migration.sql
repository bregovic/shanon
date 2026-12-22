-- CreateTable
CREATE TABLE "ar_tax_doc" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "tax_doc_num" VARCHAR(20) NOT NULL,
    "customer_id" UUID NOT NULL,
    "advance_id" UUID NOT NULL,
    "issue_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tax_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vs" VARCHAR(10),
    "currency_id" UUID,
    "doc_language" VARCHAR(40),
    "description" VARCHAR(255),
    "amount" DECIMAL(18,2) NOT NULL,
    "tax_code_id" UUID,
    "tax_base" DECIMAL(18,2),
    "tax_amount" DECIMAL(18,2),
    "status" VARCHAR(40) NOT NULL DEFAULT 'draft',
    "voucher_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "ar_tax_doc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ap_tax_doc" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "tax_doc_num" VARCHAR(20) NOT NULL,
    "external_num" VARCHAR(20),
    "vendor_id" UUID NOT NULL,
    "advance_id" UUID NOT NULL,
    "issue_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tax_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vs" VARCHAR(10),
    "currency_id" UUID,
    "doc_language" VARCHAR(40),
    "description" VARCHAR(255),
    "amount" DECIMAL(18,2) NOT NULL,
    "tax_code_id" UUID,
    "tax_base" DECIMAL(18,2),
    "tax_amount" DECIMAL(18,2),
    "status" VARCHAR(40) NOT NULL DEFAULT 'draft',
    "voucher_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "ap_tax_doc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ar_tax_doc_tenant_id_company_id_idx" ON "ar_tax_doc"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "ar_tax_doc_customer_id_idx" ON "ar_tax_doc"("customer_id");

-- CreateIndex
CREATE INDEX "ar_tax_doc_advance_id_idx" ON "ar_tax_doc"("advance_id");

-- CreateIndex
CREATE INDEX "ar_tax_doc_currency_id_idx" ON "ar_tax_doc"("currency_id");

-- CreateIndex
CREATE INDEX "ar_tax_doc_tax_code_id_idx" ON "ar_tax_doc"("tax_code_id");

-- CreateIndex
CREATE INDEX "ar_tax_doc_voucher_id_idx" ON "ar_tax_doc"("voucher_id");

-- CreateIndex
CREATE INDEX "ap_tax_doc_tenant_id_company_id_idx" ON "ap_tax_doc"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "ap_tax_doc_vendor_id_idx" ON "ap_tax_doc"("vendor_id");

-- CreateIndex
CREATE INDEX "ap_tax_doc_advance_id_idx" ON "ap_tax_doc"("advance_id");

-- CreateIndex
CREATE INDEX "ap_tax_doc_currency_id_idx" ON "ap_tax_doc"("currency_id");

-- CreateIndex
CREATE INDEX "ap_tax_doc_tax_code_id_idx" ON "ap_tax_doc"("tax_code_id");

-- CreateIndex
CREATE INDEX "ap_tax_doc_voucher_id_idx" ON "ap_tax_doc"("voucher_id");

-- AddForeignKey
ALTER TABLE "ar_tax_doc" ADD CONSTRAINT "ar_tax_doc_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_tax_doc" ADD CONSTRAINT "ar_tax_doc_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_tax_doc" ADD CONSTRAINT "ar_tax_doc_advance_id_fkey" FOREIGN KEY ("advance_id") REFERENCES "ar_advance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_tax_doc" ADD CONSTRAINT "ar_tax_doc_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "sys_currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_tax_doc" ADD CONSTRAINT "ar_tax_doc_tax_code_id_fkey" FOREIGN KEY ("tax_code_id") REFERENCES "tax_code"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ar_tax_doc" ADD CONSTRAINT "ar_tax_doc_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "gl_voucher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_tax_doc" ADD CONSTRAINT "ap_tax_doc_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_tax_doc" ADD CONSTRAINT "ap_tax_doc_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "ap_vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_tax_doc" ADD CONSTRAINT "ap_tax_doc_advance_id_fkey" FOREIGN KEY ("advance_id") REFERENCES "ap_advance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_tax_doc" ADD CONSTRAINT "ap_tax_doc_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "sys_currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_tax_doc" ADD CONSTRAINT "ap_tax_doc_tax_code_id_fkey" FOREIGN KEY ("tax_code_id") REFERENCES "tax_code"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ap_tax_doc" ADD CONSTRAINT "ap_tax_doc_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "gl_voucher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
