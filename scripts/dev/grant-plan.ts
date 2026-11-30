/** LOCAL DEV ONLY: superadmin plan grant for an imported unit. Usage: grant-plan.ts <legacyUserId> <planCode> <days> */
process.loadEnvFile(".env.local");
if (process.env.NODE_ENV === "production") throw new Error("dev only");
async function main() {
  const { prisma } = await import("../../src/lib/db/prisma");
  const { grantPlan } = await import("../../src/modules/billing/service");
  const [legacyUserId, code, days] = process.argv.slice(2);
  const org = await prisma.organization.findUniqueOrThrow({ where: { legacyUserId: Number(legacyUserId) } });
  const plan = await prisma.plan.findUniqueOrThrow({ where: { code } });
  const admin = await prisma.user.findFirstOrThrow({ where: { platformRole: "SUPERADMIN" } });
  const sub = await grantPlan({ userId: admin.id, platformRole: "SUPERADMIN" }, { organizationId: org.id, planId: plan.id, days: Number(days) });
  const after = await prisma.organization.findUniqueOrThrow({ where: { id: org.id }, include: { plan: true } });
  console.log({ plan: after.plan?.name, monthlyCredits: after.monthlyCredits, bonusCredits: after.bonusCredits, until: sub.endsAt.toISOString().slice(0, 10) });
  await prisma.$disconnect();
}
main();
export {};
