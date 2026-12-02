-- AlterTable
ALTER TABLE "ar_invoice_line" ADD COLUMN     "kh_item_code" VARCHAR(4);

-- AlterTable
ALTER TABLE "ap_invoice_line" ADD COLUMN     "kh_item_code" VARCHAR(4);

-- AlterTable
ALTER TABLE "int_document" ADD COLUMN     "reverse_charge" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "int_document_line" ADD COLUMN     "kh_item_code" VARCHAR(4);
