/** LOCAL ONLY: cleans the koteme_deploy COPY before it goes to production (never run on koteme_dev).
 *  Removes test units/users, one-time tokens; gives the superadmin a fresh random password written
 *  to .deploy/superadmin.txt (gitignored). Refuses any database not named koteme_deploy. */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Prisma, PrismaClient } from "@prisma/client";
import { hashPassword } from "../../src/lib/auth/password";

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/\/koteme_deploy(\?|$)/.test(url)) throw new Error("Refusing: DATABASE_URL must point at koteme_deploy");
  const p = new PrismaClient();
  const testOrgs = (await p.organization.findMany({ where: { legacyUserId: null, isArchive: false }, select: { id: true, name: true } }));
  const ids = testOrgs.map((o) => o.id);
  const tenantModels = Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === "organizationId") && m.name !== "Organization");
  // Children first (jobs before customers, etc.): retry passes until every table is empty for these units.
  for (let pass = 0; pass < 6; pass++) {
    let left = 0;
    for (const m of tenantModels) {
      const del = (p as unknown as Record<string, { deleteMany: (a: unknown) => Promise<{ count: number }> }>)[m.name[0].toLowerCase() + m.name.slice(1)];
      try {
        await del.deleteMany({ where: { organizationId: { in: ids } } });
      } catch {
        left++;
      }
    }
    if (!left) break;
  }
  await p.organizationLogo.deleteMany({ where: { organizationId: { in: ids } } });
  await p.organization.deleteMany({ where: { id: { in: ids } } });
  const testUsers = await p.user.deleteMany({ where: { legacySource: null, platformRole: "NONE" } });
  await p.verificationToken.deleteMany({});
  const password = randomBytes(18).toString("base64url");
  const sa = await p.user.updateMany({ where: { platformRole: "SUPERADMIN" }, data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 } } });
  const admin = await p.user.findFirst({ where: { platformRole: "SUPERADMIN" }, select: { email: true } });
  writeFileSync(".deploy/superadmin.txt", `Production superadmin login\nemail: ${admin?.email}\npassword: ${password}\nChange the email/password after first login.\n`, { mode: 0o600 });
  console.log({ removedUnits: testOrgs.map((o) => o.name), removedUsers: testUsers.count, superadminPasswordReset: sa.count, units: await p.organization.count(), users: await p.user.count(), quotations: await p.quotation.count() });
  await p.$disconnect();
}
main();
