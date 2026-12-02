-- CreateTable
CREATE TABLE "sys_usage_day" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "logins" INTEGER NOT NULL DEFAULT 0,
    "active_minutes" INTEGER NOT NULL DEFAULT 0,
    "last_seen_at" TIMESTAMP(3),

    CONSTRAINT "sys_usage_day_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sys_usage_day_tenant_id_day_idx" ON "sys_usage_day"("tenant_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "sys_usage_day_user_id_day_key" ON "sys_usage_day"("user_id", "day");

-- CreateIndex
CREATE INDEX "sys_audit_tenant_id_created_at_idx" ON "sys_audit"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "sys_usage_day" ADD CONSTRAINT "sys_usage_day_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "sys_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
