-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `inventoryLowStockEmail` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `inventoryLowStockEmailedOn` DATE NULL;

-- CreateTable
CREATE TABLE `StockCount` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    `note` VARCHAR(300) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `postedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `StockCount_organizationId_status_idx`(`organizationId`, `status`),
    UNIQUE INDEX `StockCount_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StockCountLine` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `countId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `countedQty` DECIMAL(14, 3) NOT NULL,
    `systemQty` DECIMAL(14, 3) NULL,

    UNIQUE INDEX `StockCountLine_organizationId_countId_itemId_key`(`organizationId`, `countId`, `itemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `StockCount` ADD CONSTRAINT `StockCount_organizationId_locationId_fkey` FOREIGN KEY (`organizationId`, `locationId`) REFERENCES `InventoryLocation`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockCountLine` ADD CONSTRAINT `StockCountLine_organizationId_countId_fkey` FOREIGN KEY (`organizationId`, `countId`) REFERENCES `StockCount`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockCountLine` ADD CONSTRAINT `StockCountLine_organizationId_itemId_fkey` FOREIGN KEY (`organizationId`, `itemId`) REFERENCES `InventoryItem`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
