-- AlterTable
ALTER TABLE "gab_event_attendee" ADD COLUMN     "contact_id" UUID;

-- CreateIndex
CREATE INDEX "gab_event_attendee_contact_id_idx" ON "gab_event_attendee"("contact_id");

-- AddForeignKey
ALTER TABLE "gab_event_attendee" ADD CONSTRAINT "gab_event_attendee_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
