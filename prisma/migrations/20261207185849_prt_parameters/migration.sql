-- AlterTable
ALTER TABLE "prt_template" ALTER COLUMN "color_mode" DROP DEFAULT;

-- CreateTable
CREATE TABLE "prt_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "color_mode" VARCHAR(40) NOT NULL DEFAULT 'color',
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "prt_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "prt_parameters_tenant_id_company_id_idx" ON "prt_parameters"("tenant_id", "company_id");

-- AddForeignKey
ALTER TABLE "prt_parameters" ADD CONSTRAINT "prt_parameters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- šablony bez vlastní barevnosti (dřív výchozí „barevně“) se řídí Parametry tisku
UPDATE "prt_template" SET "color_mode" = NULL WHERE "color_mode" = 'color';
