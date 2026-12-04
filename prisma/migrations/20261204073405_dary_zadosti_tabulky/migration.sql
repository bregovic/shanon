-- CreateTable
CREATE TABLE "xdar_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_num" VARCHAR(20),
    "status" VARCHAR(40) NOT NULL DEFAULT 'waiting',
    "message" VARCHAR(500),
    "external_id" VARCHAR(80),
    "source" VARCHAR(200),
    "requested_at" DATE,
    "doc_type" VARCHAR(80),
    "kind" VARCHAR(40) NOT NULL DEFAULT 'single',
    "person_type" VARCHAR(40) NOT NULL DEFAULT 'person',
    "first_name" VARCHAR(60),
    "last_name" VARCHAR(60),
    "donor_name" VARCHAR(120) NOT NULL,
    "birth_date" DATE,
    "reg_no" VARCHAR(12),
    "street" VARCHAR(120),
    "city" VARCHAR(80),
    "zip" VARCHAR(10),
    "country" VARCHAR(2) DEFAULT 'CZ',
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
    "matched_amount" DECIMAL(18,2),
    "row_hash" VARCHAR(64),
    "notes" TEXT,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xdar_request_payment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "date" DATE,
    "amount" DECIMAL(18,2),
    "vs" VARCHAR(10),
    "counter_account" VARCHAR(60),
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "reason" VARCHAR(255),
    "linked_by" VARCHAR(120),
    "linked_at" TIMESTAMP(3),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_request_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xdar_import_batch" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "file_name" VARCHAR(200),
    "loaded_at" TIMESTAMP(3),
    "summary" VARCHAR(500),
    "applied" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_import_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xdar_import_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "row_num" INTEGER,
    "status" VARCHAR(40) NOT NULL DEFAULT 'new',
    "apply" BOOLEAN NOT NULL DEFAULT false,
    "external_id" VARCHAR(80),
    "donor_name" VARCHAR(120),
    "vs" VARCHAR(10),
    "message" VARCHAR(1000),
    "values" TEXT,
    "request_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_import_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "xdar_request_tenant_id_company_id_idx" ON "xdar_request"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_request_customer_id_idx" ON "xdar_request"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "xdar_request_tenant_id_company_id_external_id_key" ON "xdar_request"("tenant_id", "company_id", "external_id");

-- CreateIndex
CREATE INDEX "xdar_request_payment_tenant_id_company_id_idx" ON "xdar_request_payment"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_request_payment_request_id_idx" ON "xdar_request_payment"("request_id");

-- CreateIndex
CREATE INDEX "xdar_request_payment_payment_id_idx" ON "xdar_request_payment"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "xdar_request_payment_tenant_id_company_id_payment_id_key" ON "xdar_request_payment"("tenant_id", "company_id", "payment_id");

-- CreateIndex
CREATE INDEX "xdar_import_batch_tenant_id_company_id_idx" ON "xdar_import_batch"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_import_line_tenant_id_company_id_idx" ON "xdar_import_line"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_import_line_batch_id_idx" ON "xdar_import_line"("batch_id");

-- CreateIndex
CREATE INDEX "xdar_import_line_request_id_idx" ON "xdar_import_line"("request_id");

-- AddForeignKey
ALTER TABLE "xdar_request" ADD CONSTRAINT "xdar_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_request" ADD CONSTRAINT "xdar_request_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_request_payment" ADD CONSTRAINT "xdar_request_payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_request_payment" ADD CONSTRAINT "xdar_request_payment_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "xdar_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_request_payment" ADD CONSTRAINT "xdar_request_payment_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "xdar_payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_import_batch" ADD CONSTRAINT "xdar_import_batch_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_import_line" ADD CONSTRAINT "xdar_import_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_import_line" ADD CONSTRAINT "xdar_import_line_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "xdar_import_batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_import_line" ADD CONSTRAINT "xdar_import_line_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "xdar_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
