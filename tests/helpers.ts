import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { resetRateLimits } from "@/lib/rate-limit";

/** Empties every table in the test database and seeds the plans tests rely on. */
export async function resetDb() {
  resetRateLimits();
  const tables = await prisma.$queryRaw<{ t: string }[]>`
    SELECT table_name AS t FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations'`;
  // FOREIGN_KEY_CHECKS is a per-connection setting: run it and every TRUNCATE on ONE connection
  // (an interactive transaction pins one), or a pooled connection may truncate with checks still on.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
    for (const { t } of tables) await tx.$executeRawUnsafe(`TRUNCATE TABLE \`${t}\``);
    await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
  }, { timeout: 60_000 });
  await prisma.plan.create({
    data: { code: "free", name: "Free", priceInr: new Prisma.Decimal(0), periodDays: 30, creditsPerMonth: 20, maxStaff: 0, isFree: true, isDefault: true },
  });
}

export const validSignup = (over: Record<string, unknown> = {}) => ({
  name: "Asha Printer",
  email: "owner@printshop.in",
  phone: "+91 98765 43210",
  password: "correct horse battery",
  unitName: "Asha Offset Printers",
  city: "Pune",
  state: "Maharashtra",
  ...over,
});
