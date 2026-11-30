-- AlterTable
ALTER TABLE `PriceItem` MODIFY `data` JSON NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX `Quotation_organizationId_id_key` ON `Quotation`(`organizationId`, `id`);

-- AddForeignKey
ALTER TABLE `Job` ADD CONSTRAINT `Job_organizationId_quotationId_fkey` FOREIGN KEY (`organizationId`, `quotationId`) REFERENCES `Quotation`(`organizationId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;


