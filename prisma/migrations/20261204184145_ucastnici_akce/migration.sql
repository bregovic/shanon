-- CreateTable
CREATE TABLE "gab_event_attendee" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "subject_id" UUID,
    "name" VARCHAR(120),
    "email" VARCHAR(254),
    "response" VARCHAR(40) NOT NULL DEFAULT 'none',
    "response_note" VARCHAR(255),
    "responded_at" TIMESTAMP(3),
    "attended" VARCHAR(40) NOT NULL DEFAULT 'unknown',
    "note" VARCHAR(255),
    "invited_at" TIMESTAMP(3),
    "token" VARCHAR(40),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_attendee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_event_attendee_tenant_id_company_id_idx" ON "gab_event_attendee"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_attendee_event_id_idx" ON "gab_event_attendee"("event_id");

-- CreateIndex
CREATE INDEX "gab_event_attendee_subject_id_idx" ON "gab_event_attendee"("subject_id");

-- CreateIndex
CREATE INDEX "gab_event_attendee_tenant_id_company_id_event_id_email_idx" ON "gab_event_attendee"("tenant_id", "company_id", "event_id", "email");

-- CreateIndex
CREATE INDEX "gab_event_attendee_tenant_id_company_id_token_idx" ON "gab_event_attendee"("tenant_id", "company_id", "token");

-- AddForeignKey
ALTER TABLE "gab_event_attendee" ADD CONSTRAINT "gab_event_attendee_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_attendee" ADD CONSTRAINT "gab_event_attendee_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event_attendee" ADD CONSTRAINT "gab_event_attendee_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
