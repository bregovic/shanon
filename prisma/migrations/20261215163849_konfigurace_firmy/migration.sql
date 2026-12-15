-- CreateTable
CREATE TABLE "sys_company_config" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(255),
    "status" VARCHAR(40) DEFAULT 'draft',
    "captured_at" TIMESTAMP(3),
    "source_company" VARCHAR(20),
    "with_master" BOOLEAN NOT NULL DEFAULT false,
    "with_connections" BOOLEAN NOT NULL DEFAULT false,
    "object_count" INTEGER,
    "record_count" INTEGER,
    "note" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "sys_company_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sys_company_config_tenant_id_idx" ON "sys_company_config"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "sys_company_config_tenant_id_code_key" ON "sys_company_config"("tenant_id", "code");
