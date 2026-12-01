-- CreateTable
CREATE TABLE `JobMaterial` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NULL,
    `description` VARCHAR(200) NOT NULL,
    `requiredQty` DECIMAL(14, 3) NOT NULL,
    `unit` VARCHAR(20) NOT NULL,
    `source` VARCHAR(10) NOT NULL,
    `paperQuality` VARCHAR(120) NULL,
    `paperGsm` INTEGER NULL,
    `sheetSize` VARCHAR(40) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `JobMaterial_organizationId_jobId_idx`(`organizationId`, `jobId`),
    UNIQUE INDEX `JobMaterial_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `JobMaterial` ADD CONSTRAINT `JobMaterial_organizationId_jobId_fkey` FOREIGN KEY (`organizationId`, `jobId`) REFERENCES `Job`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `JobMaterial` ADD CONSTRAINT `JobMaterial_organizationId_itemId_fkey` FOREIGN KEY (`organizationId`, `itemId`) REFERENCES `InventoryItem`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
