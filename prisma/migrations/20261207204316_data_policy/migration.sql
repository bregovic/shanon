-- CreateTable
CREATE TABLE "sys_data_policy" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "object_id" VARCHAR(40) NOT NULL,
    "code_kind" VARCHAR(40),
    "code_cleanup" VARCHAR(40),
    "kind" VARCHAR(40),
    "cleanup" VARCHAR(40),
    "row_count" INTEGER,
    "to_delete" INTEGER,
    "last_used" TIMESTAMP(3),
    "counted_in" VARCHAR(20),
    "note" VARCHAR(255),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "sys_data_policy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sys_data_policy_tenant_id_idx" ON "sys_data_policy"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "sys_data_policy_tenant_id_object_id_key" ON "sys_data_policy"("tenant_id", "object_id");
