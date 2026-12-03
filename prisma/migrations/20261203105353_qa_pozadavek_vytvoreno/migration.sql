-- AlterTable
ALTER TABLE "qa_issue" ADD COLUMN     "created_on" TIMESTAMP(3);

-- stávající požadavky: datum vytvoření záznamu
UPDATE "qa_issue" SET "created_on" = "created_at" WHERE "created_on" IS NULL;
