-- AlterTable
ALTER TABLE "gab_event" ADD COLUMN     "cancelled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "occurrence_date" DATE,
ADD COLUMN     "parent_id" UUID,
ADD COLUMN     "repeat_by" VARCHAR(40) DEFAULT 'date';

-- CreateTable
CREATE TABLE "gab_holiday" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "country" VARCHAR(2) NOT NULL DEFAULT 'CZ',
    "name" VARCHAR(120) NOT NULL,
    "month" INTEGER,
    "day" INTEGER,
    "easter_offset" INTEGER,
    "from_year" INTEGER,
    "to_year" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ext" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,

    CONSTRAINT "gab_holiday_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gab_holiday_tenant_id_idx" ON "gab_holiday"("tenant_id");

-- CreateIndex
CREATE INDEX "gab_event_parent_id_idx" ON "gab_event"("parent_id");

-- AddForeignKey
ALTER TABLE "gab_event" ADD CONSTRAINT "gab_event_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "gab_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
