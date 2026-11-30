-- naturalKey is normalised in code (trim + lower-case) and compared there as an exact string.
-- The table's default utf8mb4_unicode_ci treats 'matt' = 'mätt' = 'MATT', so the unique key and the
-- upsert lookup would merge different rows. Binary collation makes the DB compare exactly like the code.
-- (Prisma does not track collations, so this survives later `migrate diff` runs.)
ALTER TABLE `PriceItem` MODIFY `naturalKey` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
