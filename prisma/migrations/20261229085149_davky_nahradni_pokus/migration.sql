-- AlterTable
ALTER TABLE "sys_batch_job" ADD COLUMN     "retry_at" TIMESTAMP(3),
ADD COLUMN     "retry_count" INTEGER DEFAULT 0;
