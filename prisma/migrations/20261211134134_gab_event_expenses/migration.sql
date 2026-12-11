-- AlterTable
ALTER TABLE "sys_portal_account" ADD COLUMN     "code_hash" VARCHAR(64),
ADD COLUMN     "code_tries" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "dim1" VARCHAR(20),
ADD COLUMN     "dim2" VARCHAR(20),
ADD COLUMN     "dim3" VARCHAR(20),
ADD COLUMN     "dim4" VARCHAR(20),
ADD COLUMN     "dim5" VARCHAR(20),
ADD COLUMN     "dim6" VARCHAR(20),
ADD COLUMN     "expense_portal" VARCHAR(40) NOT NULL DEFAULT 'none',
ADD COLUMN     "split_mode" VARCHAR(40) NOT NULL DEFAULT 'equal';

-- AlterTable
ALTER TABLE "gab_event_attendee" ADD COLUMN     "claim_invoice_id" UUID,
ADD COLUMN     "exp_balance" DECIMAL(18,2),
ADD COLUMN     "exp_paid" DECIMAL(18,2),
ADD COLUMN     "exp_share" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "int_document" ADD COLUMN     "dim1" VARCHAR(20),
ADD COLUMN     "dim2" VARCHAR(20),
ADD COLUMN     "dim3" VARCHAR(20),
ADD COLUMN     "dim4" VARCHAR(20),
ADD COLUMN     "dim5" VARCHAR(20),
ADD COLUMN     "dim6" VARCHAR(20),
ADD COLUMN     "event_id" UUID,
ADD COLUMN     "payer_vendor_id" UUID;

-- CreateTable
CREATE TABLE "gab_event_expense" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "payer_id" UUID,
    "date" DATE NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "for_all" BOOLEAN NOT NULL DEFAULT true,
    "document_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gab_event_expense_share" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "expense_id" UUID NOT NULL,
    "attendee_id" UUID NOT NULL,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_expense_share_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_event_expense_tenant_id_company_id_idx" ON "gab_event_expense"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_event_id_idx" ON "gab_event_expense"("event_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_payer_id_idx" ON "gab_event_expense"("payer_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_document_id_idx" ON "gab_event_expense"("document_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_share_tenant_id_company_id_idx" ON "gab_event_expense_share"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_share_expense_id_idx" ON "gab_event_expense_share"("expense_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_share_attendee_id_idx" ON "gab_event_expense_share"("attendee_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_event_expense_share_tenant_id_company_id_expense_id_att_key" ON "gab_event_expense_share"("tenant_id", "company_id", "expense_id", "attendee_id");

-- CreateIndex
CREATE INDEX "gab_event_attendee_claim_invoice_id_idx" ON "gab_event_attendee"("claim_invoice_id");

-- CreateIndex
CREATE INDEX "int_document_payer_vendor_id_idx" ON "int_document"("payer_vendor_id");

-- CreateIndex
CREATE INDEX "int_document_event_id_idx" ON "int_document"("event_id");

-- AddForeignKey
ALTER TABLE "gab_event_attendee" ADD CONSTRAINT "gab_event_attendee_claim_invoice_id_fkey" FOREIGN KEY ("claim_invoice_id") REFERENCES "ar_invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_payer_id_fkey" FOREIGN KEY ("payer_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "int_document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense_share" ADD CONSTRAINT "gab_event_expense_share_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense_share" ADD CONSTRAINT "gab_event_expense_share_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "gab_event_expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense_share" ADD CONSTRAINT "gab_event_expense_share_attendee_id_fkey" FOREIGN KEY ("attendee_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_document" ADD CONSTRAINT "int_document_payer_vendor_id_fkey" FOREIGN KEY ("payer_vendor_id") REFERENCES "ap_vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_document" ADD CONSTRAINT "int_document_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
