-- AlterTable
ALTER TABLE `Coupon` ADD COLUMN `redemptions` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL;


