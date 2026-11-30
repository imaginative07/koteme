-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL;

-- CreateTable
CREATE TABLE `OrganizationLogo` (
    `organizationId` VARCHAR(191) NOT NULL,
    `mime` VARCHAR(20) NOT NULL,
    `data` MEDIUMBLOB NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`organizationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


