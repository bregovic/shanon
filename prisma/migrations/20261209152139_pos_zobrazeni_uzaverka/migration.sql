-- AlterTable
ALTER TABLE "pos_register" ADD COLUMN     "button_size" VARCHAR(40) NOT NULL DEFAULT 'medium',
ADD COLUMN     "item_view" VARCHAR(40) NOT NULL DEFAULT 'tiles',
ADD COLUMN     "print_shift_close" BOOLEAN NOT NULL DEFAULT false;
