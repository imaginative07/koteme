-- AlterTable
ALTER TABLE `Coupon` ADD COLUMN `active` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `maxRedemptions` INTEGER NULL;

-- AlterTable
ALTER TABLE `CreditLedger` ADD COLUMN `requestId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL;

-- AlterTable
ALTER TABLE `Subscription` ADD COLUMN `couponId` VARCHAR(191) NULL,
    ADD COLUMN `creditsPerMonth` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `periodDays` INTEGER NOT NULL DEFAULT 0,
    MODIFY `status` ENUM('PENDING', 'SUCCESS', 'FAILED', 'SUPERSEDED') NOT NULL DEFAULT 'PENDING';

-- CreateTable
CREATE TABLE `PaymentIssue` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `subscriptionId` VARCHAR(191) NULL,
    `paymentId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `amountPaise` INTEGER NOT NULL,
    `note` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `resolvedAt` DATETIME(3) NULL,

    UNIQUE INDEX `PaymentIssue_paymentId_key`(`paymentId`),
    INDEX `PaymentIssue_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `CreditLedger_requestId_key` ON `CreditLedger`(`requestId`);


