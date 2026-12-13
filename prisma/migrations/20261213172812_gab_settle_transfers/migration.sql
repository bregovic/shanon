-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "mutual_journal_id" UUID,
ADD COLUMN     "settle_payment" VARCHAR(40);

-- AlterTable
ALTER TABLE "gab_parameters" ADD COLUMN     "settle_payable_id" UUID,
ADD COLUMN     "settle_payment" VARCHAR(40) NOT NULL DEFAULT 'org',
ADD COLUMN     "settle_receivable_id" UUID;

-- AlterTable
ALTER TABLE "gl_journal_line" ADD COLUMN     "partner_account_id" UUID;

-- CreateTable
CREATE TABLE "gab_event_transfer" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "from_id" UUID NOT NULL,
    "to_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "paid_at" TIMESTAMP(3),
    "confirmed_by" VARCHAR(255),
    "journal_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_event_transfer_tenant_id_company_id_idx" ON "gab_event_transfer"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_transfer_event_id_idx" ON "gab_event_transfer"("event_id");

-- CreateIndex
CREATE INDEX "gab_event_transfer_from_id_idx" ON "gab_event_transfer"("from_id");

-- CreateIndex
CREATE INDEX "gab_event_transfer_to_id_idx" ON "gab_event_transfer"("to_id");

-- CreateIndex
CREATE INDEX "gab_event_transfer_journal_id_idx" ON "gab_event_transfer"("journal_id");

-- CreateIndex
CREATE INDEX "gab_event_mutual_journal_id_idx" ON "gab_event"("mutual_journal_id");

-- CreateIndex
CREATE INDEX "gab_parameters_settle_receivable_id_idx" ON "gab_parameters"("settle_receivable_id");

-- CreateIndex
CREATE INDEX "gab_parameters_settle_payable_id_idx" ON "gab_parameters"("settle_payable_id");

-- CreateIndex
CREATE INDEX "gl_journal_line_partner_account_id_idx" ON "gl_journal_line"("partner_account_id");

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_mutual_journal_id_fkey" FOREIGN KEY ("mutual_journal_id") REFERENCES "gl_journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_transfer" ADD CONSTRAINT "gab_event_transfer_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_transfer" ADD CONSTRAINT "gab_event_transfer_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_transfer" ADD CONSTRAINT "gab_event_transfer_from_id_fkey" FOREIGN KEY ("from_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_transfer" ADD CONSTRAINT "gab_event_transfer_to_id_fkey" FOREIGN KEY ("to_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_transfer" ADD CONSTRAINT "gab_event_transfer_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "gl_journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_parameters" ADD CONSTRAINT "gab_parameters_settle_receivable_id_fkey" FOREIGN KEY ("settle_receivable_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_parameters" ADD CONSTRAINT "gab_parameters_settle_payable_id_fkey" FOREIGN KEY ("settle_payable_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journal_line" ADD CONSTRAINT "gl_journal_line_partner_account_id_fkey" FOREIGN KEY ("partner_account_id") REFERENCES "gl_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
