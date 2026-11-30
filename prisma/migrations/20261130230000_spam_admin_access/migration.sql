-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `spamAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `User` ADD COLUMN `adminAccess` JSON NULL;
