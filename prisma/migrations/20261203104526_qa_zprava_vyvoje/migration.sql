-- CreateTable
CREATE TABLE "qa_dev_report" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "run_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "title" VARCHAR(255) NOT NULL,
    "summary" TEXT,
    "questions" TEXT,
    "sent_at" TIMESTAMP(3),
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "qa_dev_report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "qa_dev_report_tenant_id_idx" ON "qa_dev_report"("tenant_id");
