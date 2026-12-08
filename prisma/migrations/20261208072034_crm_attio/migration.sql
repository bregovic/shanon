-- AlterTable
ALTER TABLE "gab_subject" ADD COLUMN     "crm_key" VARCHAR(40),
ADD COLUMN     "crm_record_id" VARCHAR(40);

-- AlterTable
ALTER TABLE "int_connection" ADD COLUMN     "crm_changed_attr" VARCHAR(60) DEFAULT 'last_change',
ADD COLUMN     "crm_create" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "crm_key_attr" VARCHAR(60) DEFAULT 'hx_app_id',
ADD COLUMN     "crm_object" VARCHAR(60) DEFAULT 'people',
ADD COLUMN     "crm_only_with_key" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "crm_synced_at" TIMESTAMP(3);
