-- AlterTable
ALTER TABLE "pos_register" ADD COLUMN     "no_cash_count" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sale_mode" VARCHAR(40) NOT NULL DEFAULT 'receipt';
