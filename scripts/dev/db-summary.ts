/** LOCAL DEV ONLY: row counts in the dev database (legacy import status). */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
const p = new PrismaClient();
async function main() {
  const out = {
    users: await p.user.count(),
    orgs: await p.organization.count(),
    legacyOrgs: await p.organization.count({ where: { legacyUserId: { not: null } } }),
    quotations: await p.quotation.count(),
    customers: await p.customer.count(),
    globalPriceRows: await p.priceItem.count({ where: { organizationId: null } }),
    unitPriceRows: await p.priceItem.count({ where: { organizationId: { not: null } } }),
  };
  console.log(out);
  await p.$disconnect();
}
main();
