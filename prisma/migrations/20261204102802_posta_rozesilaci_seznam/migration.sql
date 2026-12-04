-- AlterTable
ALTER TABLE "int_portal" ADD COLUMN     "mail_list_id" UUID;

-- AlterTable
ALTER TABLE "int_mail" ADD COLUMN     "list_id" UUID,
ADD COLUMN     "parent_id" UUID;

-- CreateIndex
CREATE INDEX "int_portal_mail_list_id_idx" ON "int_portal"("mail_list_id");

-- CreateIndex
CREATE INDEX "int_mail_list_id_idx" ON "int_mail"("list_id");

-- CreateIndex
CREATE INDEX "int_mail_parent_id_idx" ON "int_mail"("parent_id");

-- AddForeignKey
ALTER TABLE "int_portal" ADD CONSTRAINT "int_portal_mail_list_id_fkey" FOREIGN KEY ("mail_list_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_mail" ADD CONSTRAINT "int_mail_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_mail" ADD CONSTRAINT "int_mail_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "int_mail"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
