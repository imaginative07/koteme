/**
 * Daily job (host cron, e.g. 08:00 IST): emails each Pro/Max unit's owner the items that are out of
 * stock or at/below their reorder level. At most one email per unit per IST day (safe to re-run).
 * Usage: npx tsx scripts/jobs/inventory-low-stock.ts
 */
import { existsSync } from "node:fs";

if (process.env.NODE_ENV !== "production" && existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main() {
  const { prisma } = await import("../../src/lib/db/prisma");
  const { sendLowStockDigest } = await import("../../src/modules/inventory/import-export");
  const units = await prisma.organization.findMany({ where: { isArchive: false, inventoryLowStockEmail: true }, select: { id: true } });
  const tally: Record<string, number> = {};
  let failed = 0;
  for (const u of units) {
    try {
      const r = await sendLowStockDigest(u.id);
      tally[r] = (tally[r] ?? 0) + 1;
    } catch (e) {
      failed++;
      console.error("[inventory-low-stock]", u.id, e instanceof Error ? e.message : e);
    }
  }
  console.info(`[inventory-low-stock] ${units.length} units`, tally, failed ? `${failed} failed` : "");
  await prisma.$disconnect();
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
