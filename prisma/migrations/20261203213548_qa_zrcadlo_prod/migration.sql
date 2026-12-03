-- AlterTable
ALTER TABLE "qa_feature" ADD COLUMN     "mirrored" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "qa_issue" ADD COLUMN     "mirrored" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "qa_issue_item" ADD COLUMN     "mirrored" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "qa_comment" ADD COLUMN     "mirrored" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "qa_feedback" ADD COLUMN     "mirrored" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "push_pending" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "qa_release" ADD COLUMN     "mirrored" BOOLEAN NOT NULL DEFAULT false;
