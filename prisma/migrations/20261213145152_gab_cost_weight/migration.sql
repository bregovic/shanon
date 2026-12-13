-- AlterTable
ALTER TABLE "gab_event_attendee" ADD COLUMN     "cost_weight" DECIMAL(5,2) NOT NULL DEFAULT 1.00;

-- AlterTable
ALTER TABLE "gab_event_expense" ADD COLUMN     "equal_share" BOOLEAN NOT NULL DEFAULT false;
