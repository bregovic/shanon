-- zkrácení sloupce by na delší hodnotě spadlo: rozpis změn se přesouvá do donor_changes,
-- u dříve načtených dávek stačí zkrátit (dávka se dá načíst znovu)
UPDATE "xdar_import_line" SET "donor" = left("donor", 250) WHERE length("donor") > 250;

-- AlterTable
ALTER TABLE "xdar_import_line" ADD COLUMN     "donor_changes" VARCHAR(1000),
ALTER COLUMN "donor" SET DATA TYPE VARCHAR(250);
