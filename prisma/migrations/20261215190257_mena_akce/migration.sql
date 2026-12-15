-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "currency_id" UUID;

-- CreateIndex
CREATE INDEX "gab_event_currency_id_idx" ON "gab_event"("currency_id");

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_currency_id_fkey" FOREIGN KEY ("currency_id") REFERENCES "sys_currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
