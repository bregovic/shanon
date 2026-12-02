-- AlterTable
ALTER TABLE "sys_tenant" ADD COLUMN     "demo_until" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "int_portal" ADD COLUMN     "cta_label" VARCHAR(60),
ADD COLUMN     "showcase_features" TEXT,
ADD COLUMN     "showcase_video" VARCHAR(300);

-- CreateTable
CREATE TABLE "int_demo_request" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "portal_id" UUID,
    "name" VARCHAR(120),
    "email" VARCHAR(254),
    "reg_no" VARCHAR(12),
    "company_name" VARCHAR(120),
    "status" VARCHAR(40) NOT NULL DEFAULT 'new',
    "message" VARCHAR(255),
    "token_hash" VARCHAR(64),
    "expires_at" TIMESTAMP(3),
    "confirmed_at" TIMESTAMP(3),
    "tenant_code" VARCHAR(40),
    "demo_until" TIMESTAMP(3),
    "ip_hash" VARCHAR(32),
    "requested_at" TIMESTAMP(3),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_demo_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_demo_request_tenant_id_company_id_idx" ON "int_demo_request"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "int_demo_request_portal_id_idx" ON "int_demo_request"("portal_id");

-- CreateIndex
CREATE INDEX "int_demo_request_tenant_id_company_id_token_hash_idx" ON "int_demo_request"("tenant_id", "company_id", "token_hash");

-- CreateIndex
CREATE INDEX "int_demo_request_tenant_id_company_id_ip_hash_requested_at_idx" ON "int_demo_request"("tenant_id", "company_id", "ip_hash", "requested_at");

-- CreateIndex
CREATE INDEX "int_demo_request_tenant_id_company_id_portal_id_requested_a_idx" ON "int_demo_request"("tenant_id", "company_id", "portal_id", "requested_at");

-- AddForeignKey
ALTER TABLE "int_demo_request" ADD CONSTRAINT "int_demo_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_demo_request" ADD CONSTRAINT "int_demo_request_portal_id_fkey" FOREIGN KEY ("portal_id") REFERENCES "int_portal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
