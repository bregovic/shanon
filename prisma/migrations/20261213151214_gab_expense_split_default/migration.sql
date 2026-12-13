-- AlterTable
ALTER TABLE "gab_event_expense" ALTER COLUMN "split_mode" DROP NOT NULL,
ALTER COLUMN "split_mode" DROP DEFAULT;

-- „Podle akce“ zrušeno: stávající výdaje dostanou dělení své akce
UPDATE "gab_event_expense" x SET "split_mode" = COALESCE(e."split_mode", 'equal') FROM "gab_event" e WHERE e."id" = x."event_id" AND (x."split_mode" = 'event' OR x."split_mode" IS NULL);
