-- AlterTable
ALTER TABLE "gl_journal_line" ADD COLUMN     "counter_account" VARCHAR(60),
ADD COLUMN     "counter_name" VARCHAR(100),
ADD COLUMN     "statement_line_id" UUID;

-- AlterTable
ALTER TABLE "bank_statement_line" ADD COLUMN     "counter_name" VARCHAR(140);

-- CreateIndex
CREATE INDEX "gl_journal_line_statement_line_id_idx" ON "gl_journal_line"("statement_line_id");

-- AddForeignKey
ALTER TABLE "gl_journal_line" ADD CONSTRAINT "gl_journal_line_statement_line_id_fkey" FOREIGN KEY ("statement_line_id") REFERENCES "bank_statement_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
