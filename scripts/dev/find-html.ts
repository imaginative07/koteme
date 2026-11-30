/** LOCAL DEV ONLY: finds HTML tags / entities left in imported text (price rows, customers, jobs, units). Prints table + field + value for price data only; counts for personal data. */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
const HTML = /<\/?[a-z][^>]*>|&(nbsp|amp|lt|gt|quot|#\d+);/i;
async function main() {
  const p = new PrismaClient();
  const items = await p.priceItem.findMany({ select: { id: true, table: true, organizationId: true, data: true, naturalKey: true } });
  let n = 0;
  for (const it of items) for (const [k, v] of Object.entries(it.data as Record<string, unknown>)) if (typeof v === "string" && HTML.test(v)) { n++; console.log(`${it.organizationId ? "unit  " : "global"} ${it.table}.${k}: ${JSON.stringify(v)}`); }
  console.log("price fields with HTML:", n);
  const cust = await p.customer.findMany({ select: { companyName: true, contactPerson: true, address: true } });
  console.log("customers with HTML:", cust.filter((c) => [c.companyName, c.contactPerson, c.address].some((v) => v && HTML.test(v))).length);
  const jobs = await p.job.findMany({ select: { title: true, description: true } });
  console.log("jobs with HTML:", jobs.filter((j) => [j.title, j.description].some((v) => v && HTML.test(v))).length);
  const orgs = await p.organization.findMany({ select: { name: true, address: true, termsText: true } });
  console.log("units with HTML:", orgs.filter((o) => [o.name, o.address, o.termsText].some((v) => v && HTML.test(v))).length);
  const qs = await p.quotation.findMany({ select: { itemsJson: true } });
  console.log("quotations with HTML in stored text:", qs.filter((q) => HTML.test(JSON.stringify(q.itemsJson))).length);
  await p.$disconnect();
}
main();
