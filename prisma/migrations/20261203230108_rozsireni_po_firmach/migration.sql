-- CreateTable
CREATE TABLE "sys_company_extension" (
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "extension_id" VARCHAR(60) NOT NULL,
    "enabled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sys_company_extension_pkey" PRIMARY KEY ("company_id","extension_id")
);

-- CreateIndex
CREATE INDEX "sys_company_extension_tenant_id_idx" ON "sys_company_extension"("tenant_id");

-- AddForeignKey
ALTER TABLE "sys_company_extension" ADD CONSTRAINT "sys_company_extension_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "sys_tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- dosavadní zapnutí po tenantech → všechny skutečné firmy tenanta
INSERT INTO "sys_company_extension" ("tenant_id", "company_id", "extension_id", "enabled_at")
SELECT te."tenant_id", c."id", te."extension_id", te."enabled_at"
FROM "sys_tenant_extension" te JOIN "sys_company" c ON c."tenant_id" = te."tenant_id" AND c."virtual" = false
ON CONFLICT DO NOTHING;
