-- AlterTable
ALTER TABLE "pos_register" ADD COLUMN     "item_set_id" UUID;

-- CreateTable
CREATE TABLE "pos_item_set" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "pos_item_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_item_set_line" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "item_set_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "sort_order" INTEGER DEFAULT 100,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "pos_item_set_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_item_set_tenant_id_company_id_idx" ON "pos_item_set"("tenant_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_item_set_tenant_id_company_id_code_key" ON "pos_item_set"("tenant_id", "company_id", "code");

-- CreateIndex
CREATE INDEX "pos_item_set_line_tenant_id_company_id_idx" ON "pos_item_set_line"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "pos_item_set_line_item_set_id_idx" ON "pos_item_set_line"("item_set_id");

-- CreateIndex
CREATE INDEX "pos_item_set_line_item_id_idx" ON "pos_item_set_line"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_item_set_line_tenant_id_company_id_item_set_id_item_id_key" ON "pos_item_set_line"("tenant_id", "company_id", "item_set_id", "item_id");

-- CreateIndex
CREATE INDEX "pos_register_item_set_id_idx" ON "pos_register"("item_set_id");

-- AddForeignKey
ALTER TABLE "pos_register" ADD CONSTRAINT "pos_register_item_set_id_fkey" FOREIGN KEY ("item_set_id") REFERENCES "pos_item_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_item_set" ADD CONSTRAINT "pos_item_set_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_item_set_line" ADD CONSTRAINT "pos_item_set_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_item_set_line" ADD CONSTRAINT "pos_item_set_line_item_set_id_fkey" FOREIGN KEY ("item_set_id") REFERENCES "pos_item_set"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_item_set_line" ADD CONSTRAINT "pos_item_set_line_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inv_item"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
