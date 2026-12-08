-- AlterTable
ALTER TABLE "int_mail" ADD COLUMN     "feedback_key" VARCHAR(64),
ADD COLUMN     "sent_by" VARCHAR(36);

-- CreateTable
CREATE TABLE "int_doc_feedback" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "doc_num" VARCHAR(20),
    "ref_object" VARCHAR(40),
    "ref_id" VARCHAR(36),
    "mail_id" UUID,
    "sent_to" VARCHAR(254),
    "reply_email" VARCHAR(254),
    "comment" TEXT,
    "submitted_at" TIMESTAMP(3),
    "status" VARCHAR(40) DEFAULT 'new',
    "resolution" TEXT,
    "resolved_at" TIMESTAMP(3),
    "reply_mail_id" UUID,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_doc_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_doc_feedback_tenant_id_company_id_idx" ON "int_doc_feedback"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "int_doc_feedback_mail_id_idx" ON "int_doc_feedback"("mail_id");

-- CreateIndex
CREATE INDEX "int_doc_feedback_reply_mail_id_idx" ON "int_doc_feedback"("reply_mail_id");

-- CreateIndex
CREATE INDEX "int_doc_feedback_tenant_id_company_id_ref_object_ref_id_idx" ON "int_doc_feedback"("tenant_id", "company_id", "ref_object", "ref_id");

-- AddForeignKey
ALTER TABLE "int_doc_feedback" ADD CONSTRAINT "int_doc_feedback_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_doc_feedback" ADD CONSTRAINT "int_doc_feedback_mail_id_fkey" FOREIGN KEY ("mail_id") REFERENCES "int_mail"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_doc_feedback" ADD CONSTRAINT "int_doc_feedback_reply_mail_id_fkey" FOREIGN KEY ("reply_mail_id") REFERENCES "int_mail"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
