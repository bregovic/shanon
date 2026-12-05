-- AlterTable
ALTER TABLE "tax_trans" ADD COLUMN     "deduct_pct" DECIMAL(7,4),
ADD COLUMN     "tax_full" DECIMAL(18,2);

-- AlterTable
ALTER TABLE "ap_invoice_line" ADD COLUMN     "deduct_pct" DECIMAL(7,4);

-- AlterTable
ALTER TABLE "fa_asset" ADD COLUMN     "business_from" DATE,
ADD COLUMN     "business_pct" DECIMAL(7,4);
