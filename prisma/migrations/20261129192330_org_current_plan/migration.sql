/*
  Warnings:

  - You are about to drop the column `org_key` on the `BindingPrice` table. All the data in the column will be lost.
  - You are about to drop the column `org_key` on the `PaperGsmPrice` table. All the data in the column will be lost.
  - You are about to drop the column `org_key` on the `SheetSize` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX `BindingPrice_org_key_binding_key` ON `BindingPrice`;

-- DropIndex
DROP INDEX `PaperGsmPrice_org_key_natural_key` ON `PaperGsmPrice`;

-- DropIndex
DROP INDEX `SheetSize_org_key_label_key` ON `SheetSize`;

-- AlterTable
ALTER TABLE `BindingPrice` DROP COLUMN `org_key`;

-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `planId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `PaperGsmPrice` DROP COLUMN `org_key`;

-- AlterTable
ALTER TABLE `SheetSize` DROP COLUMN `org_key`;

-- AddForeignKey
ALTER TABLE `Organization` ADD CONSTRAINT `Organization_planId_fkey` FOREIGN KEY (`planId`) REFERENCES `Plan`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
