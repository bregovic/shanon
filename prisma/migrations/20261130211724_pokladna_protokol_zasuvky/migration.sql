-- CreateTable
CREATE TABLE "pos_drawer_open" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "opened_at" TIMESTAMP(3) NOT NULL,
    "register_id" UUID NOT NULL,
    "shift_id" UUID,
    "user_id" VARCHAR(36),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "pos_drawer_open_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_drawer_open_tenant_id_company_id_idx" ON "pos_drawer_open"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "pos_drawer_open_register_id_idx" ON "pos_drawer_open"("register_id");

-- CreateIndex
CREATE INDEX "pos_drawer_open_shift_id_idx" ON "pos_drawer_open"("shift_id");

-- CreateIndex
CREATE INDEX "pos_drawer_open_tenant_id_company_id_shift_id_idx" ON "pos_drawer_open"("tenant_id", "company_id", "shift_id");

-- CreateIndex
CREATE INDEX "pos_drawer_open_tenant_id_company_id_register_id_opened_at_idx" ON "pos_drawer_open"("tenant_id", "company_id", "register_id", "opened_at");

-- AddForeignKey
ALTER TABLE "pos_drawer_open" ADD CONSTRAINT "pos_drawer_open_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_drawer_open" ADD CONSTRAINT "pos_drawer_open_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "pos_register"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_drawer_open" ADD CONSTRAINT "pos_drawer_open_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "pos_shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
