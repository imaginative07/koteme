-- Bank details a unit prints on its quotation PDFs. Only adds empty columns.
ALTER TABLE `Organization`
  ADD COLUMN `bankAccountName` VARCHAR(120) NULL,
  ADD COLUMN `bankName` VARCHAR(120) NULL,
  ADD COLUMN `bankAccountNumber` VARCHAR(20) NULL,
  ADD COLUMN `bankIfsc` VARCHAR(11) NULL,
  ADD COLUMN `bankBranch` VARCHAR(120) NULL,
  ADD COLUMN `upiId` VARCHAR(100) NULL;
