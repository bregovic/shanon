-- AlterTable
ALTER TABLE "gab_event_expense_item" ADD COLUMN     "event_id" UUID;

-- CreateIndex
CREATE INDEX "gab_event_expense_item_event_id_idx" ON "gab_event_expense_item"("event_id");

-- AddForeignKey
ALTER TABLE "gab_event_expense_item" ADD CONSTRAINT "gab_event_expense_item_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- stávající položky: akce z výdaje
UPDATE "gab_event_expense_item" i SET "event_id" = e."event_id" FROM "gab_event_expense" e WHERE e."id" = i."expense_id" AND i."event_id" IS NULL;
