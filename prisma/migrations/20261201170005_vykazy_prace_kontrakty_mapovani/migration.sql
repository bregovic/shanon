-- AlterTable
ALTER TABLE "hr_employee" ADD COLUMN     "user_id" VARCHAR(36);

-- CreateTable
CREATE TABLE "int_import_map" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "object_id" VARCHAR(60) NOT NULL,
    "note" TEXT,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_import_map_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "int_import_map_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "map_id" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'column',
    "source" VARCHAR(200),
    "field" VARCHAR(60) NOT NULL,
    "target" VARCHAR(200),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_import_map_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_contract" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "contract_num" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "customer_id" UUID,
    "currency_id" UUID,
    "rounding_hours" DECIMAL(9,2) DEFAULT 0.25,
    "valid_from" DATE,
    "valid_to" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_activity" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "billable" BOOLEAN NOT NULL DEFAULT true,
    "rate" DECIMAL(18,2),
    "item_id" UUID,
    "employee_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_timesheet" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "timesheet_num" VARCHAR(20) NOT NULL,
    "employee_id" UUID,
    "period" DATE DEFAULT CURRENT_TIMESTAMP,
    "total_hours" DECIMAL(9,2),
    "billable_hours" DECIMAL(9,2),
    "note" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_timesheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_timesheet_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "timesheet_id" UUID,
    "date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "employee_id" UUID,
    "contract_id" UUID NOT NULL,
    "activity_id" UUID,
    "hours" DECIMAL(9,2) NOT NULL,
    "description" VARCHAR(255),
    "billable" BOOLEAN NOT NULL DEFAULT true,
    "rate" DECIMAL(18,2),
    "amount" DECIMAL(18,2),
    "currency_id" UUID,
    "customer_id" UUID,
    "status" VARCHAR(40) NOT NULL DEFAULT 'open',
    "invoice_id" UUID,
    "external_id" VARCHAR(20),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "hr_timesheet_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_import_map_tenant_id_company_id_idx" ON "int_import_map"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "int_import_map_tenant_id_company_id_code_key" ON "int_import_map"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "int_import_map_line_tenant_id_company_id_idx" ON "int_import_map_line"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "int_import_map_line_map_id_idx" ON "int_import_map_line"("map_id");

-- CreateIndex
CREATE INDEX "hr_contract_tenant_id_company_id_idx" ON "hr_contract"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_contract_customer_id_idx" ON "hr_contract"("customer_id");

-- CreateIndex
CREATE INDEX "hr_contract_currency_id_idx" ON "hr_contract"("currency_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_contract_tenant_id_company_id_contract_num_key" ON "hr_contract"("tenant_id", "company_id", "contract_num");

-- CreateIndex
CREATE INDEX "hr_activity_tenant_id_company_id_idx" ON "hr_activity"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_activity_contract_id_idx" ON "hr_activity"("contract_id");

-- CreateIndex
CREATE INDEX "hr_activity_item_id_idx" ON "hr_activity"("item_id");

-- CreateIndex
CREATE INDEX "hr_activity_employee_id_idx" ON "hr_activity"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_activity_tenant_id_company_id_contract_id_code_key" ON "hr_activity"("tenant_id", "company_id", "contract_id", "code");

-- CreateIndex
CREATE INDEX "hr_timesheet_tenant_id_company_id_idx" ON "hr_timesheet"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_employee_id_idx" ON "hr_timesheet"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "hr_timesheet_tenant_id_company_id_timesheet_num_key" ON "hr_timesheet"("tenant_id", "company_id", "timesheet_num");

-- CreateIndex
CREATE UNIQUE INDEX "hr_timesheet_tenant_id_company_id_employee_id_period_key" ON "hr_timesheet"("tenant_id", "company_id", "employee_id", "period");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_tenant_id_company_id_idx" ON "hr_timesheet_line"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_timesheet_id_idx" ON "hr_timesheet_line"("timesheet_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_employee_id_idx" ON "hr_timesheet_line"("employee_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_contract_id_idx" ON "hr_timesheet_line"("contract_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_activity_id_idx" ON "hr_timesheet_line"("activity_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_currency_id_idx" ON "hr_timesheet_line"("currency_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_customer_id_idx" ON "hr_timesheet_line"("customer_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_invoice_id_idx" ON "hr_timesheet_line"("invoice_id");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_tenant_id_company_id_contract_id_status_d_idx" ON "hr_timesheet_line"("tenant_id", "company_id", "contract_id", "status", "date");

-- CreateIndex
CREATE INDEX "hr_timesheet_line_tenant_id_company_id_employee_id_date_idx" ON "hr_timesheet_line"("tenant_id", "company_id", "employee_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "hr_timesheet_line_tenant_id_company_id_external_id_key" ON "hr_timesheet_line"("tenant_id", "company_id", "external_id");

-- AddForeignKey
ALTER TABLE "int_import_map" ADD CONSTRAINT "int_import_map_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_import_map_line" ADD CONSTRAINT "int_import_map_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_import_map_line" ADD CONSTRAINT "int_import_map_line_map_id_fkey" FOREIGN KEY ("map_id") REFERENCES "int_import_map"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_contract" ADD CONSTRAINT "hr_contract_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_contract" ADD CONSTRAINT "hr_contract_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_contract" ADD CONSTRAINT "hr_contract_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "sys_currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_activity" ADD CONSTRAINT "hr_activity_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_activity" ADD CONSTRAINT "hr_activity_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "hr_contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_activity" ADD CONSTRAINT "hr_activity_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inv_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_activity" ADD CONSTRAINT "hr_activity_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet" ADD CONSTRAINT "hr_timesheet_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet" ADD CONSTRAINT "hr_timesheet_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_timesheet_id_fkey" FOREIGN KEY ("timesheet_id") REFERENCES "hr_timesheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "hr_contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "hr_activity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "sys_currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "ar_customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_timesheet_line" ADD CONSTRAINT "hr_timesheet_line_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "ar_invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
