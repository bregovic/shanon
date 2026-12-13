-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "travel_mode" VARCHAR(40) NOT NULL DEFAULT 'law',
ADD COLUMN     "wear_rate" DECIMAL(18,2) DEFAULT 1.00;
