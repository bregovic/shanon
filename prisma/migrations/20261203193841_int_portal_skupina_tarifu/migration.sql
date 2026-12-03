-- AlterTable
ALTER TABLE "int_portal" ADD COLUMN     "tariff_group_id" UUID;

-- CreateIndex
CREATE INDEX "int_portal_tariff_group_id_idx" ON "int_portal"("tariff_group_id");

-- AddForeignKey
ALTER TABLE "int_portal" ADD CONSTRAINT "int_portal_tariff_group_id_fkey" FOREIGN KEY ("tariff_group_id") REFERENCES "inv_item_group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
