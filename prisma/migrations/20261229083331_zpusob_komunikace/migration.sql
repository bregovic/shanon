-- AlterTable
ALTER TABLE "gab_subject" ADD COLUMN     "comm_channel_id" UUID;

-- CreateTable
CREATE TABLE "gab_comm_channel" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "send_email" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_comm_channel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_comm_channel_tenant_id_company_id_idx" ON "gab_comm_channel"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_comm_channel_tenant_id_company_id_code_key" ON "gab_comm_channel"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "gab_subject_comm_channel_id_idx" ON "gab_subject"("comm_channel_id");

-- AddForeignKey
ALTER TABLE "gab_subject" ADD CONSTRAINT "gab_subject_comm_channel_id_fkey" FOREIGN KEY ("comm_channel_id") REFERENCES "gab_comm_channel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_comm_channel" ADD CONSTRAINT "gab_comm_channel_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Výchozí způsoby komunikace stávajícím firmám (nové je dostanou z výchozího nastavení, commChannelSetup)
INSERT INTO "gab_comm_channel" ("id", "tenant_id", "company_id", "code", "name", "send_email")
SELECT gen_random_uuid(), c."tenant_id", c."id", v.code, v.name, v.send_email
FROM "sys_company" c
CROSS JOIN (VALUES ('EMAIL', 'E-mail', true), ('WHATSAPP', 'WhatsApp', false), ('SMS', 'SMS', false), ('POSTA', 'Pošta', false), ('OSOBNE', 'Osobně', false)) AS v(code, name, send_email)
WHERE NOT c."dat";
