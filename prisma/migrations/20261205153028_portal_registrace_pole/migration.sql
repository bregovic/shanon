-- AlterTable
ALTER TABLE "int_portal" ADD COLUMN     "app_registration" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "background_image_mobile" VARCHAR(36);

-- CreateTable
CREATE TABLE "int_portal_registration" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "portal_id" UUID,
    "kind" VARCHAR(40) NOT NULL DEFAULT 'employee',
    "status" VARCHAR(40) NOT NULL DEFAULT 'new',
    "name" VARCHAR(120),
    "first_name" VARCHAR(120) NOT NULL,
    "last_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(30),
    "reg_no" VARCHAR(12),
    "company_name" VARCHAR(120),
    "street" VARCHAR(255),
    "city" VARCHAR(255),
    "zip_code" VARCHAR(255),
    "bank_account" VARCHAR(255),
    "note" TEXT,
    "employee_id" UUID,
    "contact_id" UUID,
    "decided_by" VARCHAR(36),
    "decided_at" TIMESTAMP(3),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "int_portal_registration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "int_portal_registration_tenant_id_company_id_idx" ON "int_portal_registration"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "int_portal_registration_portal_id_idx" ON "int_portal_registration"("portal_id");

-- CreateIndex
CREATE INDEX "int_portal_registration_employee_id_idx" ON "int_portal_registration"("employee_id");

-- CreateIndex
CREATE INDEX "int_portal_registration_contact_id_idx" ON "int_portal_registration"("contact_id");

-- CreateIndex
CREATE INDEX "int_portal_registration_tenant_id_company_id_status_idx" ON "int_portal_registration"("tenant_id", "company_id", "status");

-- CreateIndex
CREATE INDEX "int_portal_registration_tenant_id_company_id_email_idx" ON "int_portal_registration"("tenant_id", "company_id", "email");

-- AddForeignKey
ALTER TABLE "int_portal_registration" ADD CONSTRAINT "int_portal_registration_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_portal_registration" ADD CONSTRAINT "int_portal_registration_portal_id_fkey" FOREIGN KEY ("portal_id") REFERENCES "int_portal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_portal_registration" ADD CONSTRAINT "int_portal_registration_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "int_portal_registration" ADD CONSTRAINT "int_portal_registration_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "int_portal_contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
