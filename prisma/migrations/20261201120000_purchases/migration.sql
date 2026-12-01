-- CreateTable
CREATE TABLE `Supplier` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `contactPerson` VARCHAR(120) NULL,
    `phone` VARCHAR(20) NULL,
    `email` VARCHAR(191) NULL,
    `gstin` VARCHAR(20) NULL,
    `address` TEXT NULL,
    `notes` TEXT NULL,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Supplier_organizationId_id_key`(`organizationId`, `id`),
    UNIQUE INDEX `Supplier_organizationId_name_key`(`organizationId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Purchase` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `supplierId` VARCHAR(191) NULL,
    `supplierName` VARCHAR(120) NOT NULL,
    `billNo` VARCHAR(40) NULL,
    `billDate` DATE NOT NULL,
    `locationId` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NULL,
    `status` ENUM('DRAFT', 'POSTED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `subtotal` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `tax` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `total` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `paid` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `notes` TEXT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `postedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Purchase_organizationId_status_billDate_idx`(`organizationId`, `status`, `billDate`),
    INDEX `Purchase_organizationId_supplierId_idx`(`organizationId`, `supplierId`),
    UNIQUE INDEX `Purchase_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PurchaseLine` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `purchaseId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `qty` DECIMAL(14, 3) NOT NULL,
    `unit` VARCHAR(10) NOT NULL,
    `stockQty` DECIMAL(14, 3) NOT NULL,
    `rate` DECIMAL(14, 4) NOT NULL,
    `gstPercent` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `amount` DECIMAL(12, 2) NOT NULL,
    `taxAmount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,

    INDEX `PurchaseLine_organizationId_purchaseId_idx`(`organizationId`, `purchaseId`),
    UNIQUE INDEX `PurchaseLine_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PurchasePayment` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `purchaseId` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `paidOn` DATE NOT NULL,
    `mode` VARCHAR(30) NULL,
    `note` VARCHAR(300) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PurchasePayment_organizationId_purchaseId_idx`(`organizationId`, `purchaseId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_organizationId_purchaseLineId_fkey` FOREIGN KEY (`organizationId`, `purchaseLineId`) REFERENCES `PurchaseLine`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Purchase` ADD CONSTRAINT `Purchase_organizationId_supplierId_fkey` FOREIGN KEY (`organizationId`, `supplierId`) REFERENCES `Supplier`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Purchase` ADD CONSTRAINT `Purchase_organizationId_locationId_fkey` FOREIGN KEY (`organizationId`, `locationId`) REFERENCES `InventoryLocation`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `Purchase` ADD CONSTRAINT `Purchase_organizationId_jobId_fkey` FOREIGN KEY (`organizationId`, `jobId`) REFERENCES `Job`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseLine` ADD CONSTRAINT `PurchaseLine_organizationId_purchaseId_fkey` FOREIGN KEY (`organizationId`, `purchaseId`) REFERENCES `Purchase`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchaseLine` ADD CONSTRAINT `PurchaseLine_organizationId_itemId_fkey` FOREIGN KEY (`organizationId`, `itemId`) REFERENCES `InventoryItem`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PurchasePayment` ADD CONSTRAINT `PurchasePayment_organizationId_purchaseId_fkey` FOREIGN KEY (`organizationId`, `purchaseId`) REFERENCES `Purchase`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
