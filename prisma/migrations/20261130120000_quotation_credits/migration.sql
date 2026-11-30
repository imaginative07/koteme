-- AlterTable
ALTER TABLE `CreditLedger` ADD COLUMN `bonusDelta` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `monthlyDelta` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `quotationSeq` INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL,
    MODIFY `legacyIds` JSON NULL;

-- AlterTable
ALTER TABLE `Quotation` ADD COLUMN `cancelledAt` DATETIME(3) NULL,
    ADD COLUMN `freeRevisionsUsed` INTEGER NOT NULL DEFAULT 0,
    MODIFY `number` VARCHAR(191) NULL,
    MODIFY `itemsJson` JSON NOT NULL;


