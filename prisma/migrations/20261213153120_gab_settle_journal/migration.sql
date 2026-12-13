-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "settle_journal_id" UUID,
ADD COLUMN     "settle_type" VARCHAR(40),
ADD COLUMN     "settled_at" TIMESTAMP(3),
ADD COLUMN     "settlement_sent_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "gab_event_attendee" ADD COLUMN     "settle_vs" VARCHAR(10);

-- AlterTable
ALTER TABLE "gab_parameters" ADD COLUMN     "bank_account_id" UUID,
ADD COLUMN     "clearing_account_id" UUID,
ADD COLUMN     "settle_type" VARCHAR(40) NOT NULL DEFAULT 'invoice';

-- CreateIndex
CREATE INDEX "gab_event_settle_journal_id_idx" ON "gab_event"("settle_journal_id");

-- CreateIndex
CREATE INDEX "gab_parameters_clearing_account_id_idx" ON "gab_parameters"("clearing_account_id");

-- CreateIndex
CREATE INDEX "gab_parameters_bank_account_id_idx" ON "gab_parameters"("bank_account_id");

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_settle_journal_id_fkey" FOREIGN KEY ("settle_journal_id") REFERENCES "gl_journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_parameters" ADD CONSTRAINT "gab_parameters_clearing_account_id_fkey" FOREIGN KEY ("clearing_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_parameters" ADD CONSTRAINT "gab_parameters_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- stávající akce: vyúčtování fakturou jako dosud
UPDATE "gab_event" SET "settle_type" = 'invoice' WHERE "settle_type" IS NULL;
