-- CreateTable
CREATE TABLE "gab_event_request_share" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "attendee_id" UUID NOT NULL,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_request_share_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_event_request_share_tenant_id_company_id_idx" ON "gab_event_request_share"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_request_share_request_id_idx" ON "gab_event_request_share"("request_id");

-- CreateIndex
CREATE INDEX "gab_event_request_share_attendee_id_idx" ON "gab_event_request_share"("attendee_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_event_request_share_tenant_id_company_id_request_id_att_key" ON "gab_event_request_share"("tenant_id", "company_id", "request_id", "attendee_id");

-- AddForeignKey
ALTER TABLE "gab_event_request_share" ADD CONSTRAINT "gab_event_request_share_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request_share" ADD CONSTRAINT "gab_event_request_share_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "gab_event_request"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_request_share" ADD CONSTRAINT "gab_event_request_share_attendee_id_fkey" FOREIGN KEY ("attendee_id") REFERENCES "gab_event_attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
