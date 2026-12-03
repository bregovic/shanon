-- CreateTable
CREATE TABLE "xdar_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "purpose_dimension_id" UUID,
    "incoming_account_id" UUID,
    "customer_group_id" UUID,
    "name_case" VARCHAR(40) NOT NULL DEFAULT 'capsToTitle',
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xdar_rule" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "priority" INTEGER DEFAULT 10,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "source" VARCHAR(40) NOT NULL DEFAULT 'vs',
    "start" INTEGER NOT NULL DEFAULT 1,
    "length" INTEGER,
    "value" VARCHAR(40),
    "direction" VARCHAR(40) NOT NULL DEFAULT 'any',
    "partner_type" VARCHAR(40),
    "account_id" UUID,
    "dimension_id" UUID,
    "dim_value" VARCHAR(20),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "xdar_payment" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "journal_line_id" UUID NOT NULL,
    "journal_id" UUID,
    "statement_line_id" UUID,
    "date" DATE,
    "amount" DECIMAL(18,2),
    "direction" VARCHAR(40),
    "vs" VARCHAR(10),
    "counter_account" VARCHAR(60),
    "counter_name" VARCHAR(100),
    "customer_id" UUID,
    "partner_type" VARCHAR(40),
    "account_id" UUID,
    "purpose" VARCHAR(20),
    "new_customer" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(40) NOT NULL DEFAULT 'check',
    "message" VARCHAR(500),
    "applied" VARCHAR(500),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "xdar_parameters_tenant_id_company_id_idx" ON "xdar_parameters"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_parameters_purpose_dimension_id_idx" ON "xdar_parameters"("purpose_dimension_id");

-- CreateIndex
CREATE INDEX "xdar_parameters_incoming_account_id_idx" ON "xdar_parameters"("incoming_account_id");

-- CreateIndex
CREATE INDEX "xdar_parameters_customer_group_id_idx" ON "xdar_parameters"("customer_group_id");

-- CreateIndex
CREATE INDEX "xdar_rule_tenant_id_company_id_idx" ON "xdar_rule"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_rule_account_id_idx" ON "xdar_rule"("account_id");

-- CreateIndex
CREATE INDEX "xdar_rule_dimension_id_idx" ON "xdar_rule"("dimension_id");

-- CreateIndex
CREATE UNIQUE INDEX "xdar_rule_tenant_id_company_id_code_key" ON "xdar_rule"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "xdar_payment_tenant_id_company_id_idx" ON "xdar_payment"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_payment_journal_line_id_idx" ON "xdar_payment"("journal_line_id");

-- CreateIndex
CREATE INDEX "xdar_payment_journal_id_idx" ON "xdar_payment"("journal_id");

-- CreateIndex
CREATE INDEX "xdar_payment_statement_line_id_idx" ON "xdar_payment"("statement_line_id");

-- CreateIndex
CREATE INDEX "xdar_payment_customer_id_idx" ON "xdar_payment"("customer_id");

-- CreateIndex
CREATE INDEX "xdar_payment_account_id_idx" ON "xdar_payment"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "xdar_payment_tenant_id_company_id_journal_line_id_key" ON "xdar_payment"("tenant_id", "company_id", "journal_line_id");

-- AddForeignKey
ALTER TABLE "xdar_parameters" ADD CONSTRAINT "xdar_parameters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_parameters" ADD CONSTRAINT "xdar_parameters_purpose_dimension_id_fkey" FOREIGN KEY ("purpose_dimension_id") REFERENCES "gl_dimension"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_parameters" ADD CONSTRAINT "xdar_parameters_incoming_account_id_fkey" FOREIGN KEY ("incoming_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_parameters" ADD CONSTRAINT "xdar_parameters_customer_group_id_fkey" FOREIGN KEY ("customer_group_id") REFERENCES "ar_group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_rule" ADD CONSTRAINT "xdar_rule_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_rule" ADD CONSTRAINT "xdar_rule_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_rule" ADD CONSTRAINT "xdar_rule_dimension_id_fkey" FOREIGN KEY ("dimension_id") REFERENCES "gl_dimension"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_payment" ADD CONSTRAINT "xdar_payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_payment" ADD CONSTRAINT "xdar_payment_journal_line_id_fkey" FOREIGN KEY ("journal_line_id") REFERENCES "gl_journal_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_payment" ADD CONSTRAINT "xdar_payment_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "gl_journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_payment" ADD CONSTRAINT "xdar_payment_statement_line_id_fkey" FOREIGN KEY ("statement_line_id") REFERENCES "bank_statement_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_payment" ADD CONSTRAINT "xdar_payment_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_payment" ADD CONSTRAINT "xdar_payment_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
