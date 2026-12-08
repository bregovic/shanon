-- AlterTable
ALTER TABLE "qa_issue" ADD COLUMN     "mail_pending" VARCHAR(10);

-- AlterTable
ALTER TABLE "qa_comment" ADD COLUMN     "event" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "posted_at" SET DATA TYPE TIMESTAMP(3);

-- dosavadní příspěvky: čas příspěvku = čas založení (dřív jen datum); kopie na TESTu převezme zrcadlo z PRODu
UPDATE "qa_comment" SET "posted_at" = "created_at" WHERE "mirrored" = false;
-- dosavadní záznamy předání (dávka qa.devDispatch) jsou systémové záznamy
UPDATE "qa_comment" SET "event" = true WHERE "text" LIKE 'Předáno vývoji (%';
