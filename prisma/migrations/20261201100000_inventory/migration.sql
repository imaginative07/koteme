-- AlterTable
ALTER TABLE `Membership` ADD COLUMN `permissions` JSON NULL;

-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `inventoryMultiLocation` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `inventoryWastagePct` DECIMAL(5, 2) NOT NULL DEFAULT 5;

-- AlterTable
ALTER TABLE `Plan` ADD COLUMN `inventory` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `InventoryCategory` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `InventoryCategory_organizationId_id_key`(`organizationId`, `id`),
    UNIQUE INDEX `InventoryCategory_organizationId_name_key`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InventoryLocation` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `InventoryLocation_organizationId_id_key`(`organizationId`, `id`),
    UNIQUE INDEX `InventoryLocation_organizationId_name_key`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InventoryItem` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `categoryId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `code` VARCHAR(40) NULL,
    `stockUnit` VARCHAR(20) NOT NULL,
    `purchaseUnit` VARCHAR(20) NULL,
    `purchaseFactor` DECIMAL(14, 3) NOT NULL DEFAULT 1,
    `reorderLevel` DECIMAL(14, 3) NOT NULL DEFAULT 0,
    `avgCost` DECIMAL(14, 4) NOT NULL DEFAULT 0,
    `paperQuality` VARCHAR(120) NULL,
    `paperGsm` INTEGER NULL,
    `sheetSize` VARCHAR(40) NULL,
    `notes` TEXT NULL,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `InventoryItem_organizationId_categoryId_idx`(`organizationId`, `categoryId`),
    UNIQUE INDEX `InventoryItem_organizationId_id_key`(`organizationId`, `id`),
    UNIQUE INDEX `InventoryItem_organizationId_name_key`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StockBalance` (
    `organizationId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `qty` DECIMAL(14, 3) NOT NULL,

    PRIMARY KEY (`organizationId`, `itemId`, `locationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StockMovement` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `type` ENUM('OPENING', 'STOCK_IN', 'PURCHASE', 'PURCHASE_RETURN', 'STOCK_OUT', 'JOB_ISSUE', 'JOB_RETURN', 'ADJUST', 'TRANSFER_OUT', 'TRANSFER_IN', 'REVERSAL') NOT NULL,
    `qty` DECIMAL(14, 3) NOT NULL,
    `unitCost` DECIMAL(14, 4) NULL,
    `reason` VARCHAR(30) NULL,
    `note` VARCHAR(500) NULL,
    `jobId` VARCHAR(191) NULL,
    `purchaseLineId` VARCHAR(191) NULL,
    `transferGroupId` VARCHAR(30) NULL,
    `reversesId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StockMovement_reversesId_key`(`reversesId`),
    INDEX `StockMovement_organizationId_itemId_createdAt_idx`(`organizationId`, `itemId`, `createdAt`),
    INDEX `StockMovement_organizationId_jobId_idx`(`organizationId`, `jobId`),
    UNIQUE INDEX `StockMovement_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `Job_organizationId_id_key` ON `Job`(`organizationId`, `id`);

-- AddForeignKey
ALTER TABLE `InventoryItem` ADD CONSTRAINT `InventoryItem_organizationId_categoryId_fkey` FOREIGN KEY (`organizationId`, `categoryId`) REFERENCES `InventoryCategory`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockBalance` ADD CONSTRAINT `StockBalance_organizationId_itemId_fkey` FOREIGN KEY (`organizationId`, `itemId`) REFERENCES `InventoryItem`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockBalance` ADD CONSTRAINT `StockBalance_organizationId_locationId_fkey` FOREIGN KEY (`organizationId`, `locationId`) REFERENCES `InventoryLocation`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_organizationId_itemId_fkey` FOREIGN KEY (`organizationId`, `itemId`) REFERENCES `InventoryItem`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_organizationId_locationId_fkey` FOREIGN KEY (`organizationId`, `locationId`) REFERENCES `InventoryLocation`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_organizationId_jobId_fkey` FOREIGN KEY (`organizationId`, `jobId`) REFERENCES `Job`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Inventory is a Pro / Max feature (owner 2026-12-01); superadmin can change it per plan.
UPDATE `Plan` SET `inventory` = true WHERE `code` IN ('pro', 'max');
