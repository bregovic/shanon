-- CreateTable
CREATE TABLE "xdar_signer" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "parameters_id" UUID NOT NULL,
    "sort_order" INTEGER,
    "subject_id" UUID NOT NULL,
    "role" VARCHAR(120),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "xdar_signer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "xdar_signer_tenant_id_company_id_idx" ON "xdar_signer"("tenant_id", "company_id");

-- CreateIndex
CREATE INDEX "xdar_signer_parameters_id_idx" ON "xdar_signer"("parameters_id");

-- CreateIndex
CREATE INDEX "xdar_signer_subject_id_idx" ON "xdar_signer"("subject_id");

-- AddForeignKey
ALTER TABLE "xdar_signer" ADD CONSTRAINT "xdar_signer_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "sys_company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_signer" ADD CONSTRAINT "xdar_signer_parameters_id_fkey" FOREIGN KEY ("parameters_id") REFERENCES "xdar_parameters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xdar_signer" ADD CONSTRAINT "xdar_signer_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "gab_subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
