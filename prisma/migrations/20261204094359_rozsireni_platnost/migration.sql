-- AlterTable
ALTER TABLE "sys_company_extension" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "valid_from" DATE,
ADD COLUMN     "valid_to" DATE;
