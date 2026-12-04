-- AlterTable
ALTER TABLE "gl_journal" ALTER COLUMN "status" SET DEFAULT 'created';

-- rozpracované deníky bez jediného řádku s účtem / partnerem = Vytvořeno
UPDATE "gl_journal" j SET "status" = 'created'
WHERE j."status" = 'draft'
  AND NOT EXISTS (
    SELECT 1 FROM "gl_journal_line" l
    WHERE l."journal_id" = j."id"
      AND (l."account_id" IS NOT NULL OR l."customer_id" IS NOT NULL OR l."vendor_id" IS NOT NULL OR l."bank_account_id" IS NOT NULL)
  );
