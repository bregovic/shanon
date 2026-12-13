-- AlterTable
ALTER TABLE "gab_event_expense" ADD COLUMN     "parent_id" UUID;

-- CreateTable
CREATE TABLE "gab_event_expense_item" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "expense_id" UUID NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "split" VARCHAR(40) NOT NULL DEFAULT 'all',
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_expense_item_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_event_expense_item_tenant_id_company_id_idx" ON "gab_event_expense_item"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_item_expense_id_idx" ON "gab_event_expense_item"("expense_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_parent_id_idx" ON "gab_event_expense"("parent_id");

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "gab_event_expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense_item" ADD CONSTRAINT "gab_event_expense_item_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense_item" ADD CONSTRAINT "gab_event_expense_item_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "gab_event_expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
