-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "car_rate" DECIMAL(18,2),
ADD COLUMN     "fuel_price" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "gab_event_expense" ADD COLUMN     "ap_invoice_id" UUID,
ADD COLUMN     "consumption" DECIMAL(18,4),
ADD COLUMN     "kind" VARCHAR(40) NOT NULL DEFAULT 'expense',
ADD COLUMN     "km" DECIMAL(18,4),
ALTER COLUMN "amount" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "gab_event_expense_ap_invoice_id_idx" ON "gab_event_expense"("ap_invoice_id");

-- AddForeignKey
ALTER TABLE "gab_event_expense" ADD CONSTRAINT "gab_event_expense_ap_invoice_id_fkey" FOREIGN KEY ("ap_invoice_id") REFERENCES "ap_invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
