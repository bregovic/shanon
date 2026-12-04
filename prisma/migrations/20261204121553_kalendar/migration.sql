-- CreateTable
CREATE TABLE "gab_calendar" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "color" VARCHAR(7) DEFAULT '#0f6cbd',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_calendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gab_event" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "calendar_id" UUID,
    "all_day" BOOLEAN NOT NULL DEFAULT false,
    "start" TIMESTAMP(3) NOT NULL,
    "end" TIMESTAMP(3),
    "location" VARCHAR(200),
    "description" TEXT,
    "subject_id" UUID,
    "list_id" UUID,
    "attendees" VARCHAR(1000),
    "repeat" VARCHAR(40) NOT NULL DEFAULT 'none',
    "repeat_every" INTEGER DEFAULT 1,
    "repeat_until" DATE,
    "uid" VARCHAR(200),
    "sequence" INTEGER DEFAULT 0,
    "invited_at" TIMESTAMP(3),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_calendar_tenant_id_company_id_idx" ON "gab_calendar"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_tenant_id_company_id_idx" ON "gab_event"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_event_calendar_id_idx" ON "gab_event"("calendar_id");

-- CreateIndex
CREATE INDEX "gab_event_subject_id_idx" ON "gab_event"("subject_id");

-- CreateIndex
CREATE INDEX "gab_event_list_id_idx" ON "gab_event"("list_id");

-- AddForeignKey
ALTER TABLE "gab_calendar" ADD CONSTRAINT "gab_calendar_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "gab_calendar"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
