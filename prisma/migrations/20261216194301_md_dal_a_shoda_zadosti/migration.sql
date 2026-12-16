-- AlterTable
ALTER TABLE "gl_trans" ADD COLUMN     "credit" DECIMAL(18,2),
ADD COLUMN     "debit" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "xdar_request" ADD COLUMN     "match_note" VARCHAR(500),
ADD COLUMN     "match_state" VARCHAR(40) DEFAULT 'unknown';

-- MD a Dal u dříve zaúčtovaných zápisů: jen se rozepíše znaménko částky, žádná data se nemění
UPDATE "gl_trans"
   SET "debit"  = CASE WHEN "amount" > 0 THEN  "amount" ELSE 0 END,
       "credit" = CASE WHEN "amount" < 0 THEN -"amount" ELSE 0 END
 WHERE "debit" IS NULL AND "credit" IS NULL;

-- stávající žádosti o dar: shodu údajů dopočítá nejbližší párování
UPDATE "xdar_request" SET "match_state" = 'unknown' WHERE "match_state" IS NULL;
