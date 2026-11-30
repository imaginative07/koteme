/** LOCAL DEV ONLY: writes the real PDF of a unit's quotation. Usage: quotation-pdf.ts <legacyUserId> <legacyQuotationId|latest> <out.pdf> */
import { writeFileSync } from "node:fs";
process.loadEnvFile(".env.local");
async function main() {
  const { prisma } = await import("../../src/lib/db/prisma");
  const { tenantDb } = await import("../../src/lib/tenancy/tenant-db");
  const { quotationPdf } = await import("../../src/modules/quotations/document");
  const org = await prisma.organization.findUniqueOrThrow({ where: { legacyUserId: Number(process.argv[2]) } });
  const q = process.argv[3] === "latest"
    ? await prisma.quotation.findFirstOrThrow({ where: { organizationId: org.id }, orderBy: { createdAt: "desc" } })
    : await prisma.quotation.findFirstOrThrow({ where: { organizationId: org.id, legacyId: Number(process.argv[3]) } });
  const r = await quotationPdf(tenantDb(org.id), org.id, q.id);
  writeFileSync(process.argv[4], r!.pdf);
  console.log("number", q.number, "total", String(q.total), "legacyTotal", (q.itemsJson as { legacyTotal?: number }).legacyTotal);
  await prisma.$disconnect();
}
main();
export {};
