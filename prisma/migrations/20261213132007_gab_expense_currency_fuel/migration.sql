-- AlterTable
ALTER TABLE "gab_event_expense" ADD COLUMN     "amount_cur" DECIMAL(18,2),
ADD COLUMN     "currency_id" UUID,
ADD COLUMN     "fuel_price" DECIMAL(18,2);

-- CreateIndex
CREATE INDEX "gab_event_expense_currency_id_idx" ON "gab_event_expense"("currency_id");

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "sys_currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
