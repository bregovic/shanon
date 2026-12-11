-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "offset_journal_id" UUID;

-- CreateIndex
CREATE INDEX "gab_event_offset_journal_id_idx" ON "gab_event"("offset_journal_id");

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_offset_journal_id_fkey" FOREIGN KEY ("offset_journal_id") REFERENCES "gl_journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
