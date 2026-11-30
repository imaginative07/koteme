-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `whatsappOnStatus` BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE `MessageLog` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `jobId` VARCHAR(191) NULL,
    `channel` VARCHAR(20) NOT NULL,
    `recipient` VARCHAR(32) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `error` VARCHAR(300) NULL,
    `sentById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MessageLog_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    INDEX `MessageLog_jobId_idx`(`jobId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
