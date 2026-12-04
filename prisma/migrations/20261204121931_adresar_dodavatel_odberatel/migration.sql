-- AlterTable
ALTER TABLE "gab_subject" ADD COLUMN     "is_customer" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_vendor" BOOLEAN NOT NULL DEFAULT false;

-- příznaky podle existujících karet (subjekt může být sdílený virtuální společností → bez omezení na firmu)
UPDATE "gab_subject" s SET "is_vendor" = true WHERE EXISTS (SELECT 1 FROM "ap_vendor" v WHERE v."subject_id" = s."id");
UPDATE "gab_subject" s SET "is_customer" = true WHERE EXISTS (SELECT 1 FROM "ar_customer" c WHERE c."subject_id" = s."id");
