-- AlterTable
ALTER TABLE "int_portal" ADD COLUMN     "app_name" VARCHAR(255),
ADD COLUMN     "app_show_name" BOOLEAN NOT NULL DEFAULT true;
