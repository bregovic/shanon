-- DropForeignKey
ALTER TABLE "xdar_payment" DROP CONSTRAINT "xdar_payment_journal_line_id_fkey";

-- DropForeignKey
ALTER TABLE "xdar_payment" DROP CONSTRAINT "xdar_payment_journal_id_fkey";

-- DropForeignKey
ALTER TABLE "xdar_payment" DROP CONSTRAINT "xdar_payment_statement_line_id_fkey";

-- DropIndex
DROP INDEX "xdar_payment_journal_line_id_idx";

-- DropIndex
DROP INDEX "xdar_payment_journal_id_idx";

-- DropIndex
DROP INDEX "xdar_payment_statement_line_id_idx";

-- AlterTable
ALTER TABLE "xdar_payment" ADD COLUMN     "journal_num" VARCHAR(20),
ALTER COLUMN "journal_line_id" SET DATA TYPE VARCHAR(36),
ALTER COLUMN "journal_id" SET DATA TYPE VARCHAR(36),
ALTER COLUMN "statement_line_id" SET DATA TYPE VARCHAR(36);
