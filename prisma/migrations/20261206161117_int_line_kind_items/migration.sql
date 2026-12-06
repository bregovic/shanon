-- AlterTable
ALTER TABLE "int_document_line" ADD COLUMN     "line_kind" VARCHAR(40);

-- AlterTable
ALTER TABLE "int_parameters" ADD COLUMN     "goods_item_id" UUID,
ADD COLUMN     "service_item_id" UUID;

-- CreateIndex
CREATE INDEX "int_parameters_goods_item_id_idx" ON "int_parameters"("goods_item_id");

-- CreateIndex
CREATE INDEX "int_parameters_service_item_id_idx" ON "int_parameters"("service_item_id");

-- AddForeignKey
ALTER TABLE "int_parameters" ADD CONSTRAINT "int_parameters_goods_item_id_fkey" FOREIGN KEY ("goods_item_id") REFERENCES "inv_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_parameters" ADD CONSTRAINT "int_parameters_service_item_id_fkey" FOREIGN KEY ("service_item_id") REFERENCES "inv_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
