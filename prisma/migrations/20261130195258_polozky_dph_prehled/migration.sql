-- AlterTable
ALTER TABLE "inv_item" ADD COLUMN     "purchase_tax_code_id" UUID,
ADD COLUMN     "sales_tax_code_id" UUID,
ADD COLUMN     "tax_rate" DECIMAL(7,4);

-- CreateIndex
CREATE INDEX "inv_item_sales_tax_code_id_idx" ON "inv_item"("sales_tax_code_id");

-- CreateIndex
CREATE INDEX "inv_item_purchase_tax_code_id_idx" ON "inv_item"("purchase_tax_code_id");

-- AddForeignKey
ALTER TABLE "inv_item" ADD CONSTRAINT "inv_item_sales_tax_code_id_fkey" FOREIGN KEY ("sales_tax_code_id") REFERENCES "tax_code"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inv_item" ADD CONSTRAINT "inv_item_purchase_tax_code_id_fkey" FOREIGN KEY ("purchase_tax_code_id") REFERENCES "tax_code"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
