-- AlterTable
ALTER TABLE "qa_issue" ADD COLUMN     "commits" VARCHAR(300),
ADD COLUMN     "dev_dispatched_at" TIMESTAMP(3),
ADD COLUMN     "dev_request" VARCHAR(40),
ADD COLUMN     "dev_requested_at" TIMESTAMP(3),
ADD COLUMN     "release_id" UUID;

-- AlterTable
ALTER TABLE "qa_feedback" ADD COLUMN     "assigned_user_id" VARCHAR(36),
ADD COLUMN     "release_id" UUID;

-- CreateTable
CREATE TABLE "qa_release" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "release_num" VARCHAR(20) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "status" VARCHAR(40) NOT NULL DEFAULT 'planned',
    "test_commit" VARCHAR(40),
    "test_at" TIMESTAMP(3),
    "prod_commit" VARCHAR(40),
    "prod_at" TIMESTAMP(3),
    "notes" TEXT,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "qa_release_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "qa_release_tenant_id_idx" ON "qa_release"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "qa_release_tenant_id_release_num_key" ON "qa_release"("tenant_id", "release_num");

-- CreateIndex
CREATE INDEX "qa_issue_release_id_idx" ON "qa_issue"("release_id");

-- CreateIndex
CREATE INDEX "qa_issue_tenant_id_dev_request_dev_dispatched_at_idx" ON "qa_issue"("tenant_id", "dev_request", "dev_dispatched_at");

-- CreateIndex
CREATE INDEX "qa_feedback_release_id_idx" ON "qa_feedback"("release_id");

-- AddForeignKey
ALTER TABLE "qa_issue" ADD CONSTRAINT "qa_issue_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "qa_release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_feedback" ADD CONSTRAINT "qa_feedback_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "qa_release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
