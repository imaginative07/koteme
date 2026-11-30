/**
 * Daily job (host cron): for every printing unit, apply plan expiry / prepaid renewal start and roll the
 * monthly credit period. One short transaction per unit under its row lock; idempotent, safe to re-run.
 * Usage: npx tsx scripts/jobs/roll-credit-periods.ts
 */
import { existsSync } from "node:fs";

if (process.env.NODE_ENV !== "production" && existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main() {
  const { prisma } = await import("../../src/lib/db/prisma");
  const { TX_OPTIONS, ensureCurrentPeriod, lockOrganization } = await import("../../src/modules/billing/credits");
  const units = await prisma.organization.findMany({ where: { isArchive: false }, select: { id: true } });
  let failed = 0;
  for (const u of units) {
    try {
      await prisma.$transaction(async (tx) => ensureCurrentPeriod(tx, await lockOrganization(tx, u.id)), TX_OPTIONS);
    } catch (e) {
      failed++;
      console.error("[roll-credit-periods]", u.id, e instanceof Error ? e.message : e);
    }
  }
  console.info(`[roll-credit-periods] ${units.length - failed}/${units.length} units ok`);
  await prisma.$disconnect();
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
