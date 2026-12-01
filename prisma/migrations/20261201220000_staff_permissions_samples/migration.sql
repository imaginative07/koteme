-- AlterTable
ALTER TABLE `InventoryItem` ADD COLUMN `isSample` BOOLEAN NOT NULL DEFAULT false;

-- Per-staff permissions for every module (2026-12-01): existing staff keep exactly what they could do
-- before (BASELINE in src/lib/auth/permissions.ts), plus any inventory keys the owner already ticked.
UPDATE `Membership` SET `permissions` = JSON_MERGE_PRESERVE(`permissions`, '["quotations.view", "quotations.edit", "quotations.finalise", "quotations.send", "customers.view", "customers.edit", "jobs.view", "jobs.edit", "jobs.money", "jobs.payments"]')
  WHERE `role` = 'STAFF' AND `permissions` IS NOT NULL AND JSON_TYPE(`permissions`) = 'ARRAY';
UPDATE `Membership` SET `permissions` = '["quotations.view", "quotations.edit", "quotations.finalise", "quotations.send", "customers.view", "customers.edit", "jobs.view", "jobs.edit", "jobs.money", "jobs.payments"]'
  WHERE `role` = 'STAFF' AND (`permissions` IS NULL OR JSON_TYPE(`permissions`) <> 'ARRAY');
