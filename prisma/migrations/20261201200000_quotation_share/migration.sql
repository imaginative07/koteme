-- AlterTable
ALTER TABLE `MessageLog` ADD COLUMN `quotationId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `QuotationShare` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `quotationId` VARCHAR(191) NOT NULL,
    `revision` INTEGER NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `views` INTEGER NOT NULL DEFAULT 0,
    `lastViewedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `QuotationShare_tokenHash_key`(`tokenHash`),
    INDEX `QuotationShare_organizationId_quotationId_idx`(`organizationId`, `quotationId`),
    UNIQUE INDEX `QuotationShare_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `MessageLog_quotationId_createdAt_idx` ON `MessageLog`(`quotationId`, `createdAt`);

-- CreateIndex
CREATE INDEX `MessageLog_recipient_createdAt_idx` ON `MessageLog`(`recipient`, `createdAt`);

-- CreateIndex
CREATE INDEX `MessageLog_channel_createdAt_idx` ON `MessageLog`(`channel`, `createdAt`);

-- AddForeignKey
ALTER TABLE `QuotationShare` ADD CONSTRAINT `QuotationShare_organizationId_quotationId_fkey` FOREIGN KEY (`organizationId`, `quotationId`) REFERENCES `Quotation`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
