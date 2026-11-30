-- DropTable
DROP TABLE `BindingPrice`;

-- DropTable
DROP TABLE `PaperGsmPrice`;

-- DropTable
DROP TABLE `SheetSize`;

-- CreateTable
CREATE TABLE `PriceItem` (
    `id` VARCHAR(191) NOT NULL,
    `organizationId` VARCHAR(191) NULL,
    `org_key` VARCHAR(191) NOT NULL,
    `table` VARCHAR(40) NOT NULL,
    `naturalKey` VARCHAR(191) NOT NULL,
    `baseId` VARCHAR(191) NULL,
    `data` JSON NOT NULL,
    `legacyIds` JSON NULL,
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `PriceItem_table_organizationId_idx`(`table`, `organizationId`),
    INDEX `PriceItem_baseId_idx`(`baseId`),
    UNIQUE INDEX `PriceItem_org_key_table_naturalKey_key`(`org_key`, `table`, `naturalKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PriceItem` ADD CONSTRAINT `PriceItem_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `PriceItem` ADD CONSTRAINT `PriceItem_baseId_fkey` FOREIGN KEY (`baseId`) REFERENCES `PriceItem`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ---------------------------------------------------------------------------
-- Hand-written: org_key must equal COALESCE(organizationId, 'GLOBAL') so the unique key
-- (org_key, table, naturalKey) also stops duplicate GLOBAL rows. Not tracked by Prisma.
-- ---------------------------------------------------------------------------
ALTER TABLE `PriceItem` ADD CONSTRAINT `PriceItem_org_key_matches`
  CHECK (`org_key` = COALESCE(`organizationId`, 'GLOBAL'));
-- A global row can never be an override.
ALTER TABLE `PriceItem` ADD CONSTRAINT `PriceItem_global_has_no_base`
  CHECK (`organizationId` IS NOT NULL OR `baseId` IS NULL);
