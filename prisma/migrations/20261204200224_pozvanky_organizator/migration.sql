-- AlterTable
ALTER TABLE "gab_calendar" ADD COLUMN     "confirm_recurring" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notify_email" VARCHAR(254),
ADD COLUMN     "remind_days" INTEGER DEFAULT 7;

-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "background_image" VARCHAR(36),
ADD COLUMN     "logo" VARCHAR(36),
ADD COLUMN     "organizer" VARCHAR(36),
ADD COLUMN     "state" VARCHAR(40) NOT NULL DEFAULT 'confirmed';

-- AlterTable
ALTER TABLE "gab_event_attendee" ADD COLUMN     "arrive_date" DATE,
ADD COLUMN     "invite_status" VARCHAR(40) NOT NULL DEFAULT 'none',
ADD COLUMN     "leave_date" DATE;

-- už rozeslané pozvánky = Odesláno; organizátor stávajících akcí = kdo je založil
UPDATE "gab_event_attendee" SET "invite_status" = 'sent' WHERE "invited_at" IS NOT NULL;
UPDATE "gab_event" SET "organizer" = "created_by"::text WHERE "organizer" IS NULL AND "created_by" IS NOT NULL;
