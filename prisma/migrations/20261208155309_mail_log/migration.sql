-- CreateTable
CREATE TABLE "sys_mail_log" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "sent_at" TIMESTAMP(3),
    "mail_company_id" UUID,
    "channel" VARCHAR(40),
    "kind" VARCHAR(40),
    "mail_to" VARCHAR(500),
    "actual_to" VARCHAR(500),
    "subject" VARCHAR(250),
    "status" VARCHAR(40),
    "error" VARCHAR(255),
    "delivery" VARCHAR(40),
    "delivery_at" TIMESTAMP(3),
    "provider_id" VARCHAR(250),
    "user_id" VARCHAR(36),
    "source_object" VARCHAR(40),
    "source_id" VARCHAR(36),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "sys_mail_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sys_mail_log_tenant_id_idx" ON "sys_mail_log"("tenant_id");

-- CreateIndex
CREATE INDEX "sys_mail_log_mail_company_id_idx" ON "sys_mail_log"("mail_company_id");

-- CreateIndex
CREATE INDEX "sys_mail_log_tenant_id_sent_at_idx" ON "sys_mail_log"("tenant_id", "sent_at");

-- CreateIndex
CREATE INDEX "sys_mail_log_tenant_id_delivery_sent_at_idx" ON "sys_mail_log"("tenant_id", "delivery", "sent_at");

-- AddForeignKey
ALTER TABLE "sys_mail_log" ADD CONSTRAINT "sys_mail_log_mail_company_id_fkey" FOREIGN KEY ("mail_company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
