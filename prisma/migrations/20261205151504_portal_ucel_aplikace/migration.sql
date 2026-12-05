-- portály s „Adresa otevře aplikaci“ → účel Aplikace
UPDATE "int_portal" SET "purpose" = 'app' WHERE "app_entry" = true;

-- AlterTable
ALTER TABLE "int_portal" DROP COLUMN "app_entry";
