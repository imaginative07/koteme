-- DropIndex
DROP INDEX `BindingPrice_organizationId_binding_key` ON `BindingPrice`;

-- DropIndex
DROP INDEX `PaperGsmPrice_organizationId_isSpecial_sheetSize_paperQualit_key` ON `PaperGsmPrice`;

-- DropIndex
DROP INDEX `SheetSize_organizationId_label_key` ON `SheetSize`;

-- AlterTable
ALTER TABLE `AiProvider` MODIFY `settings` JSON NULL;

-- AlterTable
ALTER TABLE `BindingPrice` ADD COLUMN `org_key` VARCHAR(191) NOT NULL;

-- AlterTable
ALTER TABLE `Conversation` MODIFY `quoteSpec` JSON NULL;

-- AlterTable
ALTER TABLE `ConversationMessage` MODIFY `content` JSON NOT NULL;

-- AlterTable
ALTER TABLE `PaperGsmPrice` ADD COLUMN `org_key` VARCHAR(191) NOT NULL;

-- AlterTable
ALTER TABLE `Plan` MODIFY `features` JSON NULL;

-- AlterTable
ALTER TABLE `PlatformSetting` MODIFY `value` JSON NOT NULL;

-- AlterTable
ALTER TABLE `Quotation` MODIFY `itemsJson` JSON NOT NULL;

-- AlterTable
ALTER TABLE `SheetSize` ADD COLUMN `org_key` VARCHAR(191) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX `BindingPrice_org_key_binding_key` ON `BindingPrice`(`org_key`, `binding`);

-- CreateIndex
CREATE UNIQUE INDEX `PaperGsmPrice_org_key_isSpecial_sheetSize_paperQuality_gsm_key` ON `PaperGsmPrice`(`org_key`, `isSpecial`, `sheetSize`, `paperQuality`, `gsm`);

-- CreateIndex
CREATE UNIQUE INDEX `SheetSize_org_key_label_key` ON `SheetSize`(`org_key`, `label`);


-- ---------------------------------------------------------------------------
-- Hand-written. org_key must equal COALESCE(organizationId, 'GLOBAL') so the unique keys above
-- also stop duplicate GLOBAL rows (NULLs are distinct in MySQL unique indexes).
-- Replaces the generated columns from the init migration, which `migrate dev` dropped as drift.
-- CHECK constraints are not tracked by Prisma, so later migrations leave them alone.
-- ---------------------------------------------------------------------------
ALTER TABLE `SheetSize` ADD CONSTRAINT `SheetSize_org_key_matches`
  CHECK (`org_key` = COALESCE(`organizationId`, 'GLOBAL'));
ALTER TABLE `PaperGsmPrice` ADD CONSTRAINT `PaperGsmPrice_org_key_matches`
  CHECK (`org_key` = COALESCE(`organizationId`, 'GLOBAL'));
ALTER TABLE `BindingPrice` ADD CONSTRAINT `BindingPrice_org_key_matches`
  CHECK (`org_key` = COALESCE(`organizationId`, 'GLOBAL'));
