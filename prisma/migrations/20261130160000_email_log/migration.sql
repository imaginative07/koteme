-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL;

-- CreateTable
CREATE TABLE `EmailLog` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `quotationId` VARCHAR(191) NULL,
    `recipient` VARCHAR(191) NOT NULL,
    `sentById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `EmailLog_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    INDEX `EmailLog_quotationId_createdAt_idx`(`quotationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


