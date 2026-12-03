-- AlterTable
ALTER TABLE "org_entity" ADD COLUMN     "doc_copy" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "doc_copy_email" VARCHAR(254);
