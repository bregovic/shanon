-- AlterTable
ALTER TABLE "gab_subject" ADD COLUMN     "birth_date" DATE;

-- CreateTable
CREATE TABLE "xfgt_rank" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sort_order" INTEGER DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xfgt_rank_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "xfgt_rank_tenant_id_company_id_idx" ON "xfgt_rank"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "xfgt_rank_tenant_id_company_id_code_key" ON "xfgt_rank"("tenant_id", "company_id", "code");

-- AddForeignKey
ALTER TABLE "xfgt_rank" ADD CONSTRAINT "xfgt_rank_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
