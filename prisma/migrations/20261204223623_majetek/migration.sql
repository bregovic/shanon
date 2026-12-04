-- AlterTable
ALTER TABLE "ap_invoice_line" ADD COLUMN     "fa_asset_id" UUID,
ADD COLUMN     "fa_use" VARCHAR(40);

-- CreateTable
CREATE TABLE "fa_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL DEFAULT 'FA',
    "threshold" DECIMAL(18,2) DEFAULT 80000,
    "start_next_month" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_tax_group" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "years" INTEGER NOT NULL,
    "straight_first" DECIMAL(7,2),
    "straight_next" DECIMAL(7,2),
    "straight_increased" DECIMAL(7,2),
    "acc_first" INTEGER,
    "acc_next" INTEGER,
    "acc_increased" INTEGER,
    "valid_from" DATE,
    "examples" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_tax_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_book_def" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'accounting',
    "posts_to_gl" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_book_def_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_asset_type" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'movable',
    "asset_account_id" UUID,
    "accum_account_id" UUID,
    "in_progress_account_id" UUID,
    "depreciation_account_id" UUID,
    "disposal_account_id" UUID,
    "expense_account_id" UUID,
    "tax_group_id" UUID,
    "tax_method" VARCHAR(40) DEFAULT 'straight',
    "life_months" INTEGER,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_asset_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_asset" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "asset_num" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "regime" VARCHAR(40) NOT NULL DEFAULT 'company',
    "type_id" UUID,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'movable',
    "parent_id" UUID,
    "relation" VARCHAR(40),
    "status" VARCHAR(40) NOT NULL DEFAULT 'acquiring',
    "description" TEXT,
    "serial_num" VARCHAR(60),
    "location" VARCHAR(255),
    "responsible" VARCHAR(36),
    "vendor_id" UUID,
    "acquisition_date" DATE,
    "in_service_date" DATE,
    "warranty_to" DATE,
    "image" VARCHAR(36),
    "dim1" VARCHAR(20),
    "dim2" VARCHAR(20),
    "dim3" VARCHAR(20),
    "dim4" VARCHAR(20),
    "dim5" VARCHAR(20),
    "dim6" VARCHAR(20),
    "cost" DECIMAL(18,2),
    "accumulated" DECIMAL(18,2),
    "net_value" DECIMAL(18,2),
    "tax_net_value" DECIMAL(18,2),
    "costs_total" DECIMAL(18,2),
    "disposal_kind" VARCHAR(40),
    "disposal_price" DECIMAL(18,2),
    "disposal_date" DATE,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_book" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "book_def_id" UUID NOT NULL,
    "method" VARCHAR(40) NOT NULL DEFAULT 'linear',
    "tax_group_id" UUID,
    "life_months" INTEGER,
    "start_date" DATE,
    "salvage" DECIMAL(18,2),
    "opening_cost" DECIMAL(18,2),
    "opening_accum" DECIMAL(18,2),
    "opening_years" INTEGER,
    "cost" DECIMAL(18,2),
    "accumulated" DECIMAL(18,2),
    "net_value" DECIMAL(18,2),
    "increased" BOOLEAN NOT NULL DEFAULT false,
    "suspend_year" INTEGER,
    "depreciated_to" DATE,
    "years_done" INTEGER,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_book_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_trans" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "book_def_id" UUID,
    "date" DATE NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "amount" DECIMAL(18,2),
    "description" VARCHAR(255),
    "source_object" VARCHAR(20),
    "source_id" VARCHAR(36),
    "document_num" VARCHAR(20),
    "voucher_id" UUID,
    "run_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_trans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_depreciation_run" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_num" VARCHAR(20) NOT NULL,
    "book_def_id" UUID NOT NULL,
    "date_to" DATE NOT NULL,
    "status" VARCHAR(40) NOT NULL DEFAULT 'draft',
    "total" DECIMAL(18,2),
    "count" INTEGER,
    "warnings" TEXT,
    "voucher_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_depreciation_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fa_depreciation_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "amount" DECIMAL(18,2),
    "months" INTEGER,
    "net_before" DECIMAL(18,2),
    "note" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "fa_depreciation_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fa_parameters_tenant_id_company_id_idx" ON "fa_parameters"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_parameters_tenant_id_company_id_code_key" ON "fa_parameters"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "fa_tax_group_tenant_id_company_id_idx" ON "fa_tax_group"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_tax_group_tenant_id_company_id_code_key" ON "fa_tax_group"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "fa_book_def_tenant_id_company_id_idx" ON "fa_book_def"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_book_def_tenant_id_company_id_code_key" ON "fa_book_def"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "fa_asset_type_tenant_id_company_id_idx" ON "fa_asset_type"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_asset_account_id_idx" ON "fa_asset_type"("asset_account_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_accum_account_id_idx" ON "fa_asset_type"("accum_account_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_in_progress_account_id_idx" ON "fa_asset_type"("in_progress_account_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_depreciation_account_id_idx" ON "fa_asset_type"("depreciation_account_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_disposal_account_id_idx" ON "fa_asset_type"("disposal_account_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_expense_account_id_idx" ON "fa_asset_type"("expense_account_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_tax_group_id_idx" ON "fa_asset_type"("tax_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_asset_type_tenant_id_company_id_code_key" ON "fa_asset_type"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "fa_asset_tenant_id_company_id_idx" ON "fa_asset"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_asset_type_id_idx" ON "fa_asset"("type_id");

-- CreateIndex
CREATE INDEX "fa_asset_parent_id_idx" ON "fa_asset"("parent_id");

-- CreateIndex
CREATE INDEX "fa_asset_vendor_id_idx" ON "fa_asset"("vendor_id");

-- CreateIndex
CREATE INDEX "fa_asset_tenant_id_company_id_parent_id_idx" ON "fa_asset"("tenant_id", "company_id", "parent_id");

-- CreateIndex
CREATE INDEX "fa_asset_tenant_id_company_id_status_idx" ON "fa_asset"("tenant_id", "company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "fa_asset_tenant_id_company_id_asset_num_key" ON "fa_asset"("tenant_id", "company_id", "asset_num");

-- CreateIndex
CREATE INDEX "fa_book_tenant_id_company_id_idx" ON "fa_book"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_book_asset_id_idx" ON "fa_book"("asset_id");

-- CreateIndex
CREATE INDEX "fa_book_book_def_id_idx" ON "fa_book"("book_def_id");

-- CreateIndex
CREATE INDEX "fa_book_tax_group_id_idx" ON "fa_book"("tax_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_book_tenant_id_company_id_asset_id_book_def_id_key" ON "fa_book"("tenant_id", "company_id", "asset_id", "book_def_id");

-- CreateIndex
CREATE INDEX "fa_trans_tenant_id_company_id_idx" ON "fa_trans"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_trans_asset_id_idx" ON "fa_trans"("asset_id");

-- CreateIndex
CREATE INDEX "fa_trans_book_def_id_idx" ON "fa_trans"("book_def_id");

-- CreateIndex
CREATE INDEX "fa_trans_voucher_id_idx" ON "fa_trans"("voucher_id");

-- CreateIndex
CREATE INDEX "fa_trans_run_id_idx" ON "fa_trans"("run_id");

-- CreateIndex
CREATE INDEX "fa_trans_tenant_id_company_id_asset_id_book_def_id_date_idx" ON "fa_trans"("tenant_id", "company_id", "asset_id", "book_def_id", "date");

-- CreateIndex
CREATE INDEX "fa_trans_tenant_id_company_id_source_object_source_id_idx" ON "fa_trans"("tenant_id", "company_id", "source_object", "source_id");

-- CreateIndex
CREATE INDEX "fa_depreciation_run_tenant_id_company_id_idx" ON "fa_depreciation_run"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_depreciation_run_book_def_id_idx" ON "fa_depreciation_run"("book_def_id");

-- CreateIndex
CREATE INDEX "fa_depreciation_run_voucher_id_idx" ON "fa_depreciation_run"("voucher_id");

-- CreateIndex
CREATE UNIQUE INDEX "fa_depreciation_run_tenant_id_company_id_run_num_key" ON "fa_depreciation_run"("tenant_id", "company_id", "run_num");

-- CreateIndex
CREATE INDEX "fa_depreciation_line_tenant_id_company_id_idx" ON "fa_depreciation_line"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "fa_depreciation_line_run_id_idx" ON "fa_depreciation_line"("run_id");

-- CreateIndex
CREATE INDEX "fa_depreciation_line_asset_id_idx" ON "fa_depreciation_line"("asset_id");

-- CreateIndex
CREATE INDEX "fa_depreciation_line_book_id_idx" ON "fa_depreciation_line"("book_id");

-- CreateIndex
CREATE INDEX "ap_invoice_line_fa_asset_id_idx" ON "ap_invoice_line"("fa_asset_id");

-- AddForeignKey
ALTER TABLE "ap_invoice_line" ADD CONSTRAINT "ap_invoice_line_fa_asset_id_fkey" FOREIGN KEY ("fa_asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_parameters" ADD CONSTRAINT "fa_parameters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_tax_group" ADD CONSTRAINT "fa_tax_group_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_book_def" ADD CONSTRAINT "fa_book_def_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_asset_account_id_fkey" FOREIGN KEY ("asset_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_accum_account_id_fkey" FOREIGN KEY ("accum_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_in_progress_account_id_fkey" FOREIGN KEY ("in_progress_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_depreciation_account_id_fkey" FOREIGN KEY ("depreciation_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_disposal_account_id_fkey" FOREIGN KEY ("disposal_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_expense_account_id_fkey" FOREIGN KEY ("expense_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset_type" ADD CONSTRAINT "fa_asset_type_tax_group_id_fkey" FOREIGN KEY ("tax_group_id") REFERENCES "fa_tax_group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset" ADD CONSTRAINT "fa_asset_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset" ADD CONSTRAINT "fa_asset_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "fa_asset_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset" ADD CONSTRAINT "fa_asset_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_asset" ADD CONSTRAINT "fa_asset_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "ap_vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_book" ADD CONSTRAINT "fa_book_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_book" ADD CONSTRAINT "fa_book_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_book" ADD CONSTRAINT "fa_book_book_def_id_fkey" FOREIGN KEY ("book_def_id") REFERENCES "fa_book_def"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_book" ADD CONSTRAINT "fa_book_tax_group_id_fkey" FOREIGN KEY ("tax_group_id") REFERENCES "fa_tax_group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_trans" ADD CONSTRAINT "fa_trans_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_trans" ADD CONSTRAINT "fa_trans_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_trans" ADD CONSTRAINT "fa_trans_book_def_id_fkey" FOREIGN KEY ("book_def_id") REFERENCES "fa_book_def"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_trans" ADD CONSTRAINT "fa_trans_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "gl_voucher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_trans" ADD CONSTRAINT "fa_trans_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "fa_depreciation_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_run" ADD CONSTRAINT "fa_depreciation_run_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_run" ADD CONSTRAINT "fa_depreciation_run_book_def_id_fkey" FOREIGN KEY ("book_def_id") REFERENCES "fa_book_def"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_run" ADD CONSTRAINT "fa_depreciation_run_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "gl_voucher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_line" ADD CONSTRAINT "fa_depreciation_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_line" ADD CONSTRAINT "fa_depreciation_line_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "fa_depreciation_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_line" ADD CONSTRAINT "fa_depreciation_line_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fa_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fa_depreciation_line" ADD CONSTRAINT "fa_depreciation_line_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "fa_book"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
