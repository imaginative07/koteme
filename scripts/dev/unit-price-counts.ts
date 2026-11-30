/** LOCAL DEV ONLY: private price rows per table for an imported unit. */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const p = new PrismaClient();
  const org = await p.organization.findUniqueOrThrow({ where: { legacyUserId: Number(process.argv[2]) } });
  const rows = await p.priceItem.groupBy({ by: ["table"], where: { organizationId: org.id }, _count: true });
  console.log(rows.map((r) => `${r.table}:${r._count}`).join(" "));
  const g = await p.priceItem.findMany({ where: { organizationId: org.id, table: "gsm_prices" }, select: { data: true } });
  console.log("gsm_prices qualities", g.map((x) => (x.data as { paper_quality: string }).paper_quality));
  await p.$disconnect();
}
main();
