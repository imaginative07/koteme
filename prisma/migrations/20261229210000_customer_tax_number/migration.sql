-- GST or other tax number of a unit's customer. Only adds an empty column.
ALTER TABLE `Customer` ADD COLUMN `taxNumber` VARCHAR(30) NULL;
