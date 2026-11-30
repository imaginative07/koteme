/** LOCAL DEV ONLY (one-off): removes the unit wrongly created for legacy user 1 (owner of the DEFAULT price
 *  lists in the old app, not a printing unit). Its one payment record moves to the archive unit. */
import { PrismaClient } from "@prisma/client";
process.loadEnvFile(".env.local");
async function main() {
  const p = new PrismaClient();
  const org = await p.organization.findUnique({ where: { legacyUserId: 1 } });
  if (!org) return console.log("nothing to undo");
  const archive = await p.organization.findFirstOrThrow({ where: { isArchive: true } });
  const r = await p.$transaction(async (tx) => {
    const moved = await tx.subscription.updateMany({ where: { organizationId: org.id }, data: { organizationId: archive.id } });
    const prices = await tx.priceItem.deleteMany({ where: { organizationId: org.id } });
    const ledger = await tx.creditLedger.deleteMany({ where: { organizationId: org.id } });
    await tx.organizationLogo.deleteMany({ where: { organizationId: org.id } });
    const members = await tx.membership.findMany({ where: { organizationId: org.id }, select: { userId: true } });
    await tx.membership.deleteMany({ where: { organizationId: org.id } });
    let users = 0;
    for (const m of members) {
      const u = await tx.user.findUnique({ where: { id: m.userId }, select: { legacyUserId: true, platformRole: true, _count: { select: { memberships: true } } } });
      if (u && u.legacyUserId === 1 && u.platformRole === "NONE" && u._count.memberships === 0) { await tx.user.delete({ where: { id: m.userId } }); users++; }
    }
    await tx.organization.delete({ where: { id: org.id } });
    return { movedPayments: moved.count, prices: prices.count, ledger: ledger.count, users };
  });
  console.log("undone", r);
  await p.$disconnect();
}
main();
