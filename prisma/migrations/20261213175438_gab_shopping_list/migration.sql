-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "shopping_list" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "gab_event_expense_item" ADD COLUMN     "attendee_id" UUID,
ADD COLUMN     "request_id" UUID;

-- CreateTable
CREATE TABLE "gab_event_shop" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "vendor_id" UUID,
    "buyer_id" UUID,
    "status" VARCHAR(40) NOT NULL DEFAULT 'open',
    "expense_id" UUID,
    "order_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_shop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gab_event_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "shop_id" UUID,
    "attendee_id" UUID,
    "description" VARCHAR(255) NOT NULL,
    "qty" DECIMAL(18,4) DEFAULT 1,
    "unit" VARCHAR(10),
    "personal" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(40) NOT NULL DEFAULT 'requested',
    "expense_item_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_event_shop_tenant_id_company_id_idx" ON "gab_event_shop"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_shop_event_id_idx" ON "gab_event_shop"("event_id");

-- CreateIndex
CREATE INDEX "gab_event_shop_vendor_id_idx" ON "gab_event_shop"("vendor_id");

-- CreateIndex
CREATE INDEX "gab_event_shop_buyer_id_idx" ON "gab_event_shop"("buyer_id");

-- CreateIndex
CREATE INDEX "gab_event_shop_expense_id_idx" ON "gab_event_shop"("expense_id");

-- CreateIndex
CREATE INDEX "gab_event_shop_order_id_idx" ON "gab_event_shop"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_event_shop_tenant_id_company_id_event_id_name_key" ON "gab_event_shop"("tenant_id", "company_id", "event_id", "name");

-- CreateIndex
CREATE INDEX "gab_event_request_tenant_id_company_id_idx" ON "gab_event_request"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_request_event_id_idx" ON "gab_event_request"("event_id");

-- CreateIndex
CREATE INDEX "gab_event_request_shop_id_idx" ON "gab_event_request"("shop_id");

-- CreateIndex
CREATE INDEX "gab_event_request_attendee_id_idx" ON "gab_event_request"("attendee_id");

-- CreateIndex
CREATE INDEX "gab_event_request_expense_item_id_idx" ON "gab_event_request"("expense_item_id");

-- CreateIndex
CREATE INDEX "gab_event_request_tenant_id_company_id_event_id_shop_id_idx" ON "gab_event_request"("tenant_id", "company_id", "event_id", "shop_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_item_attendee_id_idx" ON "gab_event_expense_item"("attendee_id");

-- CreateIndex
CREATE INDEX "gab_event_expense_item_request_id_idx" ON "gab_event_expense_item"("request_id");

-- AddForeignKey
ALTER TABLE "gab_event_expense_item" ADD CONSTRAINT "gab_event_expense_item_attendee_id_fkey" FOREIGN KEY ("attendee_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_expense_item" ADD CONSTRAINT "gab_event_expense_item_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "gab_event_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_shop" ADD CONSTRAINT "gab_event_shop_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_shop" ADD CONSTRAINT "gab_event_shop_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_shop" ADD CONSTRAINT "gab_event_shop_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "ap_vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_shop" ADD CONSTRAINT "gab_event_shop_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_shop" ADD CONSTRAINT "gab_event_shop_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "gab_event_expense"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_shop" ADD CONSTRAINT "gab_event_shop_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "ap_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request" ADD CONSTRAINT "gab_event_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request" ADD CONSTRAINT "gab_event_request_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request" ADD CONSTRAINT "gab_event_request_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "gab_event_shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request" ADD CONSTRAINT "gab_event_request_attendee_id_fkey" FOREIGN KEY ("attendee_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request" ADD CONSTRAINT "gab_event_request_expense_item_id_fkey" FOREIGN KEY ("expense_item_id") REFERENCES "gab_event_expense_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
