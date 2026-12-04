-- AlterTable
ALTER TABLE "xdar_parameters" ADD COLUMN     "post_unsorted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "xdar_rule" ADD COLUMN     "stop" BOOLEAN NOT NULL DEFAULT false;
