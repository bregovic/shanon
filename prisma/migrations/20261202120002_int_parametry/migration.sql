-- CreateTable
CREATE TABLE "int_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL DEFAULT 'INT',
    "import_payment_state" VARCHAR(40),
    "responsible" VARCHAR(36),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_parameters_tenant_id_company_id_idx" ON "int_parameters"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "int_parameters_tenant_id_company_id_code_key" ON "int_parameters"("tenant_id", "company_id", "code");

-- AddForeignKey
ALTER TABLE "int_parameters" ADD CONSTRAINT "int_parameters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- dosavadní nastavení z napojení vytěžování (OCR) → parametry firmy (první napojení s vyplněnou hodnotou, aktivní napřed)
INSERT INTO "int_parameters" ("id", "tenant_id", "company_id", "code", "import_payment_state", "responsible")
SELECT gen_random_uuid(), c."tenant_id", c."company_id", 'INT',
  (SELECT x."import_payment_state" FROM "int_connection" x WHERE x."company_id" = c."company_id" AND x."kind" = 'ocr' AND x."import_payment_state" IS NOT NULL ORDER BY x."active" DESC, x."code" LIMIT 1),
  (SELECT x."responsible" FROM "int_connection" x WHERE x."company_id" = c."company_id" AND x."kind" = 'ocr' AND x."responsible" IS NOT NULL ORDER BY x."active" DESC, x."code" LIMIT 1)
FROM (SELECT DISTINCT "tenant_id", "company_id" FROM "int_connection" WHERE "kind" = 'ocr' AND ("import_payment_state" IS NOT NULL OR "responsible" IS NOT NULL)) c;

-- AlterTable
ALTER TABLE "int_connection" DROP COLUMN "import_payment_state",
DROP COLUMN "responsible";
