-- DropForeignKey
ALTER TABLE "gab_event" DROP CONSTRAINT "gab_event_list_id_fkey";

-- DropForeignKey
ALTER TABLE "int_portal" DROP CONSTRAINT "int_portal_mail_list_id_fkey";

-- DropForeignKey
ALTER TABLE "int_mail" DROP CONSTRAINT "int_mail_list_id_fkey";

-- CreateTable
CREATE TABLE "gab_mailing_list" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_mailing_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gab_mailing_list_member" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "list_id" UUID NOT NULL,
    "email" VARCHAR(254),
    "name" VARCHAR(120),
    "subject_id" UUID,
    "unsubscribed" BOOLEAN NOT NULL DEFAULT false,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_mailing_list_member_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_mailing_list_tenant_id_company_id_idx" ON "gab_mailing_list"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_mailing_list_tenant_id_company_id_name_key" ON "gab_mailing_list"("tenant_id", "company_id", "name");

-- CreateIndex
CREATE INDEX "gab_mailing_list_member_tenant_id_company_id_idx" ON "gab_mailing_list_member"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "gab_mailing_list_member_list_id_idx" ON "gab_mailing_list_member"("list_id");

-- CreateIndex
CREATE INDEX "gab_mailing_list_member_subject_id_idx" ON "gab_mailing_list_member"("subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "gab_mailing_list_member_tenant_id_company_id_list_id_email_key" ON "gab_mailing_list_member"("tenant_id", "company_id", "list_id", "email");

-- Převod: záznamy adresáře použité jako rozesílací seznam (pošta, pozvánky, portál) → distribuční seznamy
-- se stejným id (odkazy zůstanou platné); členové = e-mail subjektu a jeho e-mailové kontakty.
WITH used AS (
  SELECT list_id AS id FROM "int_mail" WHERE list_id IS NOT NULL
  UNION SELECT list_id FROM "gab_event" WHERE list_id IS NOT NULL
  UNION SELECT mail_list_id FROM "int_portal" WHERE mail_list_id IS NOT NULL
), src AS (
  SELECT s.id, s.tenant_id, s.company_id, s.name,
         ROW_NUMBER() OVER (PARTITION BY s.tenant_id, s.company_id, s.name ORDER BY s.id) AS rn
  FROM "gab_subject" s JOIN used u ON u.id = s.id
)
INSERT INTO "gab_mailing_list" ("id", "tenant_id", "company_id", "name", "description")
SELECT id, tenant_id, company_id,
       CASE WHEN rn = 1 THEN LEFT(name, 120) ELSE LEFT(name, 110) || ' (' || rn || ')' END,
       'Převedeno ze záznamu adresáře ' || name
FROM src;

INSERT INTO "gab_mailing_list_member" ("id", "tenant_id", "company_id", "list_id", "email", "name")
SELECT gen_random_uuid(), l.tenant_id, l.company_id, l.id, e.email, NULL
FROM "gab_mailing_list" l
JOIN LATERAL (
  SELECT DISTINCT LOWER(TRIM(x)) AS email FROM (
    SELECT s.email AS x FROM "gab_subject" s WHERE s.id = l.id
    UNION ALL SELECT c.value FROM "gab_contact" c WHERE c.subject_id = l.id AND c.kind = 'email'
  ) t WHERE x IS NOT NULL AND TRIM(x) <> ''
) e ON TRUE
ON CONFLICT DO NOTHING;

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "gab_mailing_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_mailing_list" ADD CONSTRAINT "gab_mailing_list_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_mailing_list_member" ADD CONSTRAINT "gab_mailing_list_member_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_mailing_list_member" ADD CONSTRAINT "gab_mailing_list_member_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "gab_mailing_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gab_mailing_list_member" ADD CONSTRAINT "gab_mailing_list_member_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_portal" ADD CONSTRAINT "int_portal_mail_list_id_fkey" FOREIGN KEY ("mail_list_id") REFERENCES "gab_mailing_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_mail" ADD CONSTRAINT "int_mail_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "gab_mailing_list"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
