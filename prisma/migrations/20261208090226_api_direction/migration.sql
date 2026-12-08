-- AlterTable
ALTER TABLE "int_connection" ADD COLUMN     "direction" VARCHAR(40) DEFAULT 'both';

-- napojení CRM (Attio) přechází pod druh API se směrem IN (stahování)
UPDATE "int_connection" SET "kind" = 'api', "direction" = 'in' WHERE "kind" = 'crm';
UPDATE "int_connection" SET "direction" = 'both' WHERE "direction" IS NULL;
