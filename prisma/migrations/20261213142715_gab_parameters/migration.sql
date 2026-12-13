-- AlterTable
ALTER TABLE "gab_event" ALTER COLUMN "travel_mode" DROP NOT NULL,
ALTER COLUMN "travel_mode" DROP DEFAULT,
ALTER COLUMN "wear_rate" DROP DEFAULT;

-- CreateTable
CREATE TABLE "gab_parameters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL DEFAULT 'ADRESAR',
    "travel_mode" VARCHAR(40) NOT NULL DEFAULT 'law',
    "car_rate" DECIMAL(18,2),
    "wear_rate" DECIMAL(18,2) DEFAULT 1.00,
    "fuel_price" DECIMAL(18,2),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_parameters_tenant_id_company_id_idx" ON "gab_parameters"("tenant_id", "company_id");

-- AddForeignKey
ALTER TABLE "gab_parameters" ADD CONSTRAINT "gab_parameters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
