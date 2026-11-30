/** LOCAL DEV ONLY: creates (or resets) a verified owner test account + printing unit from .env.local. */
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../../src/lib/auth/password";

process.loadEnvFile(".env.local");
if (process.env.NODE_ENV === "production") throw new Error("dev only");

async function main() {
  const prisma = new PrismaClient();
  const email = process.env.OWNER_DEV_EMAIL!.trim().toLowerCase();
  const passwordHash = await hashPassword(process.env.OWNER_DEV_PASSWORD!);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({ where: { email }, data: { passwordHash, emailVerified: new Date(), sessionVersion: { increment: 1 } } });
    console.info("owner password reset for", email);
  } else {
    const free = await prisma.plan.findFirstOrThrow({ where: { isDefault: true } });
    await prisma.$transaction(async (tx) => {
      const now = new Date();
      const user = await tx.user.create({ data: { email, name: "Demo Owner", phone: "+91 90000 11111", passwordHash, emailVerified: now, onboardedAt: now } });
      const org = await tx.organization.create({
        data: { name: "Demo Printing Unit", city: "Pune", state: "Maharashtra", status: "ACTIVE", slug: "demo-printing-unit", planId: free.id, monthlyCredits: free.creditsPerMonth, currentPeriodStart: now },
      });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: "OWNER" } });
      await tx.creditLedger.create({ data: { organizationId: org.id, delta: free.creditsPerMonth, monthlyDelta: free.creditsPerMonth, reason: "PLAN_GRANT", bucket: "MONTHLY", periodStart: now } });
    });
    console.info("owner account created:", email, "(unit: Demo Printing Unit)");
  }
  await prisma.$disconnect();
}
main();
