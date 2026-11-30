-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `legacyEmail` VARCHAR(191) NULL,
    `needsMerge` BOOLEAN NOT NULL DEFAULT false,
    `phone` VARCHAR(191) NULL,
    `name` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NULL,
    `legacyPasswordWrapped` VARCHAR(191) NULL,
    `sessionVersion` INTEGER NOT NULL DEFAULT 1,
    `onboardedAt` DATETIME(3) NULL,
    `emailVerified` DATETIME(3) NULL,
    `image` VARCHAR(191) NULL,
    `platformRole` ENUM('NONE', 'ADMIN', 'SUPERADMIN') NOT NULL DEFAULT 'NONE',
    `legacyUserId` INTEGER NULL,
    `legacySource` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `User_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Organization` (
    `id` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED') NOT NULL DEFAULT 'PENDING_VERIFICATION',
    `name` VARCHAR(191) NOT NULL,
    `address` VARCHAR(191) NULL,
    `city` VARCHAR(191) NULL,
    `state` VARCHAR(191) NULL,
    `gstin` VARCHAR(191) NULL,
    `logoUrl` VARCHAR(191) NULL,
    `termsText` TEXT NULL,
    `trialEndsAt` DATETIME(3) NULL,
    `monthlyCredits` INTEGER NOT NULL DEFAULT 0,
    `bonusCredits` INTEGER NOT NULL DEFAULT 0,
    `currentPeriodStart` DATETIME(3) NULL,
    `legacyUserId` INTEGER NULL,
    `isArchive` BOOLEAN NOT NULL DEFAULT false,
    `slug` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Organization_legacyUserId_key`(`legacyUserId`),
    UNIQUE INDEX `Organization_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Membership` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `role` ENUM('OWNER', 'STAFF') NOT NULL,

    INDEX `Membership_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `Membership_userId_organizationId_key`(`userId`, `organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Plan` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `priceInr` DECIMAL(12, 2) NOT NULL,
    `periodDays` INTEGER NOT NULL,
    `creditsPerMonth` INTEGER NOT NULL,
    `maxStaff` INTEGER NOT NULL,
    `aiMessagesPerMonth` INTEGER NOT NULL DEFAULT 0,
    `publicWidget` BOOLEAN NOT NULL DEFAULT false,
    `publicAiMessagesPerMonth` INTEGER NOT NULL DEFAULT 0,
    `features` JSON NULL,
    `isFree` BOOLEAN NOT NULL DEFAULT false,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `imageUrl` VARCHAR(191) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `legacyPlanId` INTEGER NULL,

    UNIQUE INDEX `Plan_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditLedger` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `delta` INTEGER NOT NULL,
    `reason` ENUM('PLAN_GRANT', 'QUOTATION', 'QUOTATION_REVISION', 'QUOTATION_REFUND', 'ADMIN_ADJUST', 'EXPIRY', 'MIGRATION') NOT NULL,
    `bucket` VARCHAR(191) NOT NULL,
    `quotationId` VARCHAR(191) NULL,
    `revision` INTEGER NULL,
    `periodStart` DATETIME(3) NULL,
    `subscriptionId` VARCHAR(191) NULL,
    `note` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CreditLedger_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    UNIQUE INDEX `CreditLedger_quotationId_revision_reason_key`(`quotationId`, `revision`, `reason`),
    UNIQUE INDEX `CreditLedger_organizationId_reason_periodStart_key`(`organizationId`, `reason`, `periodStart`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Coupon` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `discountPct` DECIMAL(5, 2) NOT NULL,
    `validFrom` DATE NOT NULL,
    `validTo` DATE NOT NULL,
    `planId` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `Coupon_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Subscription` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `planId` VARCHAR(191) NOT NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `baseAmount` DECIMAL(12, 2) NOT NULL,
    `discountAmount` DECIMAL(12, 2) NOT NULL,
    `gstAmount` DECIMAL(12, 2) NOT NULL,
    `totalAmount` DECIMAL(12, 2) NOT NULL,
    `couponCode` VARCHAR(191) NULL,
    `provider` VARCHAR(191) NOT NULL DEFAULT 'razorpay',
    `providerOrderId` VARCHAR(191) NULL,
    `providerTxnId` VARCHAR(191) NULL,
    `grantedByAdmin` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('PENDING', 'SUCCESS', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `legacyId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Subscription_providerOrderId_key`(`providerOrderId`),
    UNIQUE INDEX `Subscription_providerTxnId_key`(`providerTxnId`),
    INDEX `Subscription_organizationId_endsAt_idx`(`organizationId`, `endsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Customer` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `companyName` VARCHAR(191) NOT NULL,
    `contactPerson` VARCHAR(191) NULL,
    `mobile` VARCHAR(191) NULL,
    `whatsapp` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `address` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `Customer_organizationId_idx`(`organizationId`),
    UNIQUE INDEX `Customer_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Job` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `quotationId` VARCHAR(191) NULL,
    `title` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `quantity` INTEGER NULL,
    `amount` DECIMAL(12, 2) NULL,
    `paid` DECIMAL(12, 2) NULL,
    `balance` DECIMAL(12, 2) NULL,
    `orderDate` DATE NULL,
    `deliveryDate` DATE NULL,
    `workStatus` ENUM('PENDING', 'ONGOING', 'COMPLETED', 'DELIVERED') NOT NULL DEFAULT 'PENDING',
    `deletedAt` DATETIME(3) NULL,
    `legacyId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Job_organizationId_workStatus_idx`(`organizationId`, `workStatus`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Quotation` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `number` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'DRAFT',
    `finalisedAt` DATETIME(3) NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `firstFinalisedAt` DATETIME(3) NULL,
    `legacyFreeRevisionUsed` BOOLEAN NOT NULL DEFAULT false,
    `legacyId` INTEGER NULL,
    `subtotal` DECIMAL(12, 2) NOT NULL,
    `taxAmount` DECIMAL(12, 2) NOT NULL,
    `total` DECIMAL(12, 2) NOT NULL,
    `itemsJson` JSON NOT NULL,
    `createdById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Quotation_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    UNIQUE INDEX `Quotation_organizationId_number_key`(`organizationId`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SheetSize` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NULL,
    `baseId` VARCHAR(191) NULL,
    `label` VARCHAR(191) NOT NULL,
    `widthIn` DECIMAL(8, 2) NOT NULL,
    `heightIn` DECIMAL(8, 2) NOT NULL,
    `paperKind` INTEGER NOT NULL,

    INDEX `SheetSize_baseId_idx`(`baseId`),
    UNIQUE INDEX `SheetSize_organizationId_label_key`(`organizationId`, `label`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PaperGsmPrice` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NULL,
    `baseId` VARCHAR(191) NULL,
    `paperQuality` VARCHAR(191) NOT NULL,
    `gsm` INTEGER NOT NULL,
    `sheetSize` VARCHAR(191) NOT NULL,
    `pricePerSheet` DECIMAL(12, 4) NOT NULL,
    `isSpecial` BOOLEAN NOT NULL DEFAULT false,

    INDEX `PaperGsmPrice_baseId_idx`(`baseId`),
    UNIQUE INDEX `PaperGsmPrice_organizationId_isSpecial_sheetSize_paperQualit_key`(`organizationId`, `isSpecial`, `sheetSize`, `paperQuality`, `gsm`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BindingPrice` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NULL,
    `baseId` VARCHAR(191) NULL,
    `binding` VARCHAR(191) NOT NULL,
    `bindingType` VARCHAR(191) NULL,
    `minQuantity` INTEGER NOT NULL,
    `uptoThousand` INTEGER NOT NULL,
    `priceSmall` DECIMAL(12, 2) NOT NULL,
    `priceMedium` DECIMAL(12, 2) NOT NULL,
    `priceLarge` DECIMAL(12, 2) NOT NULL,
    `priceSmallOver1k` DECIMAL(12, 2) NOT NULL,
    `priceMediumOver1k` DECIMAL(12, 2) NOT NULL,
    `priceLargeOver1k` DECIMAL(12, 2) NOT NULL,
    `minimumPrice` DECIMAL(12, 2) NOT NULL,
    `imposePrice` DECIMAL(12, 2) NOT NULL,
    `imposePriceOver1k` DECIMAL(12, 2) NOT NULL,
    `foldingPrice` DECIMAL(12, 2) NOT NULL,
    `foldingPriceOver1k` DECIMAL(12, 2) NOT NULL,

    INDEX `BindingPrice_baseId_idx`(`baseId`),
    UNIQUE INDEX `BindingPrice_organizationId_binding_key`(`organizationId`, `binding`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PlatformSetting` (
    `key` VARCHAR(191) NOT NULL,
    `value` JSON NOT NULL,
    `updatedBy` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiProvider` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NULL,
    `provider` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `model` VARCHAR(191) NOT NULL,
    `apiKeyEncrypted` TEXT NOT NULL,
    `apiKeyLast4` VARCHAR(191) NOT NULL,
    `keyVersion` INTEGER NOT NULL DEFAULT 1,
    `settings` JSON NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Conversation` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `surface` VARCHAR(191) NOT NULL,
    `quoteSpec` JSON NULL,
    `specConfirmedAt` DATETIME(3) NULL,
    `tokenBudgetUsed` INTEGER NOT NULL DEFAULT 0,
    `title` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Conversation_organizationId_updatedAt_idx`(`organizationId`, `updatedAt`),
    UNIQUE INDEX `Conversation_organizationId_id_key`(`organizationId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ConversationMessage` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `conversationId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(191) NOT NULL,
    `content` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ConversationMessage_organizationId_conversationId_createdAt_idx`(`organizationId`, `conversationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiUsage` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `providerId` VARCHAR(191) NOT NULL,
    `model` VARCHAR(191) NOT NULL,
    `inputTokens` INTEGER NOT NULL,
    `outputTokens` INTEGER NOT NULL,
    `cacheReadTokens` INTEGER NOT NULL DEFAULT 0,
    `countsAsMessage` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AiUsage_organizationId_createdAt_idx`(`organizationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `QuoteRequest` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `conversationId` VARCHAR(191) NOT NULL,
    `quotationId` VARCHAR(191) NULL,
    `contactName` VARCHAR(191) NOT NULL,
    `contactPhone` VARCHAR(191) NULL,
    `contactEmail` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'NEW',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `QuoteRequest_organizationId_status_idx`(`organizationId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Account` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(191) NOT NULL,
    `providerAccountId` VARCHAR(191) NOT NULL,
    `refresh_token` TEXT NULL,
    `access_token` TEXT NULL,
    `expires_at` INTEGER NULL,
    `token_type` VARCHAR(191) NULL,
    `scope` VARCHAR(191) NULL,
    `id_token` TEXT NULL,
    `session_state` VARCHAR(191) NULL,

    INDEX `Account_userId_idx`(`userId`),
    UNIQUE INDEX `Account_provider_providerAccountId_key`(`provider`, `providerAccountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VerificationToken` (
    `identifier` VARCHAR(191) NOT NULL,
    `token` VARCHAR(191) NOT NULL,
    `expires` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VerificationToken_token_key`(`token`),
    UNIQUE INDEX `VerificationToken_identifier_token_key`(`identifier`, `token`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Invite` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `role` ENUM('OWNER', 'STAFF') NOT NULL DEFAULT 'STAFF',
    `tokenHash` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `acceptedAt` DATETIME(3) NULL,
    `invitedById` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `Invite_tokenHash_key`(`tokenHash`),
    INDEX `Invite_organizationId_idx`(`organizationId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Membership` ADD CONSTRAINT `Membership_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Membership` ADD CONSTRAINT `Membership_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Coupon` ADD CONSTRAINT `Coupon_planId_fkey` FOREIGN KEY (`planId`) REFERENCES `Plan`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Subscription` ADD CONSTRAINT `Subscription_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Subscription` ADD CONSTRAINT `Subscription_planId_fkey` FOREIGN KEY (`planId`) REFERENCES `Plan`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Customer` ADD CONSTRAINT `Customer_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Job` ADD CONSTRAINT `Job_organizationId_customerId_fkey` FOREIGN KEY (`organizationId`, `customerId`) REFERENCES `Customer`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Quotation` ADD CONSTRAINT `Quotation_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Quotation` ADD CONSTRAINT `Quotation_organizationId_customerId_fkey` FOREIGN KEY (`organizationId`, `customerId`) REFERENCES `Customer`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ConversationMessage` ADD CONSTRAINT `ConversationMessage_organizationId_conversationId_fkey` FOREIGN KEY (`organizationId`, `conversationId`) REFERENCES `Conversation`(`organizationId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Account` ADD CONSTRAINT `Account_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written (docs/architecture/06-target-schema.md, 08-plans-and-credits.md)
-- MySQL/MariaDB treat NULLs as distinct in UNIQUE indexes, so @@unique([organizationId, ...])
-- does not stop duplicate GLOBAL rows (organizationId IS NULL). org_key closes that gap.
-- ---------------------------------------------------------------------------
ALTER TABLE `SheetSize`
  ADD COLUMN `org_key` VARCHAR(191) AS (COALESCE(`organizationId`, 'GLOBAL')) STORED,
  ADD UNIQUE INDEX `SheetSize_org_key_label_key` (`org_key`, `label`);

ALTER TABLE `PaperGsmPrice`
  ADD COLUMN `org_key` VARCHAR(191) AS (COALESCE(`organizationId`, 'GLOBAL')) STORED,
  ADD UNIQUE INDEX `PaperGsmPrice_org_key_natural_key` (`org_key`, `isSpecial`, `sheetSize`, `paperQuality`, `gsm`);

ALTER TABLE `BindingPrice`
  ADD COLUMN `org_key` VARCHAR(191) AS (COALESCE(`organizationId`, 'GLOBAL')) STORED,
  ADD UNIQUE INDEX `BindingPrice_org_key_binding_key` (`org_key`, `binding`);

-- Quotation debits/refunds must carry quotationId + revision, otherwise NULLs bypass
-- the (quotationId, revision, reason) unique key and a double debit becomes possible.
ALTER TABLE `CreditLedger`
  ADD CONSTRAINT `CreditLedger_quotation_rows_need_revision`
  CHECK (`reason` NOT IN ('QUOTATION', 'QUOTATION_REVISION', 'QUOTATION_REFUND')
         OR (`quotationId` IS NOT NULL AND `revision` IS NOT NULL));
