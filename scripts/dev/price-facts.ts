/** LOCAL DEV ONLY: shows the price rows a data fix will touch (price data only). */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const p = new PrismaClient();
  const org = await p.organization.findUniqueOrThrow({ where: { legacyUserId: 3 } });
  const kraft = await p.priceItem.findMany({ where: { table: "gsm_prices", naturalKey: { contains: "natural kraft" } }, select: { organizationId: true, data: true, baseId: true } });
  console.log("natural kraft:", kraft.map((k) => ({ scope: k.organizationId ? "unit" : "global", data: k.data, linked: !!k.baseId })));
  const sheets = await p.priceItem.findMany({ where: { table: "sheet", OR: [{ organizationId: null }, { organizationId: org.id }] }, select: { organizationId: true, data: true } });
  for (const s of sheets) console.log(s.organizationId ? "unit  " : "global", JSON.stringify(s.data));
  const usedKraft = await p.quotation.count({ where: { organizationId: org.id } });
  console.log("unit quotations:", usedKraft);
  await p.$disconnect();
}
main();
