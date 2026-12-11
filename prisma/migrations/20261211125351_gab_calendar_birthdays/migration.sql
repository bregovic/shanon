-- AlterTable
ALTER TABLE "gab_calendar" ADD COLUMN     "birthdays" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "name_days" BOOLEAN NOT NULL DEFAULT false;
