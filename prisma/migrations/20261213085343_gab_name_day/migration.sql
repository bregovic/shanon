-- CreateTable
CREATE TABLE "gab_name_day" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "country" VARCHAR(2) NOT NULL DEFAULT 'CZ',
    "name" VARCHAR(120) NOT NULL,
    "month" INTEGER NOT NULL,
    "day" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_name_day_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_name_day_tenant_id_idx" ON "gab_name_day"("tenant_id");

-- CreateIndex
CREATE INDEX "gab_name_day_tenant_id_country_name_idx" ON "gab_name_day"("tenant_id", "country", "name");

-- CreateIndex
CREATE UNIQUE INDEX "gab_name_day_tenant_id_country_name_month_day_key" ON "gab_name_day"("tenant_id", "country", "name", "month", "day");
