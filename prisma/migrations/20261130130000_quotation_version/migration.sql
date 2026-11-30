-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL;

-- AlterTable
ALTER TABLE `Quotation` ADD COLUMN `version` INTEGER NOT NULL DEFAULT 1;


