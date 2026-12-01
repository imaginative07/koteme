import { PrismaClient, Prisma } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";

// Idempotent: safe to run again. Superadmin can change every plan value later in /admin/plans.
const prisma = new PrismaClient();

const PLANS = [
  { code: "free", name: "Free", priceInr: "0", periodDays: 30, creditsPerMonth: 20, maxStaff: 0, aiMessagesPerMonth: 50, publicAiMessagesPerMonth: 0, publicWidget: false, isFree: true, isDefault: true, sortOrder: 1 },
  { code: "pro", name: "Pro", priceInr: "10000", periodDays: 365, creditsPerMonth: 150, maxStaff: 3, aiMessagesPerMonth: 1000, publicAiMessagesPerMonth: 300, publicWidget: true, inventory: true, isFree: false, isDefault: false, sortOrder: 2 },
  { code: "max", name: "Max", priceInr: "14900", periodDays: 365, creditsPerMonth: 1000, maxStaff: 10, aiMessagesPerMonth: 5000, publicAiMessagesPerMonth: 1500, publicWidget: true, inventory: true, isFree: false, isDefault: false, sortOrder: 3 },
];

const SETTINGS: Record<string, Prisma.InputJsonValue> = {
  "signup.open": true,
  "signup.smsOtp": false,
  "auth.google": false,
  "credits.createCost": 1,
  "credits.revisionCost": 1,
  "credits.freeRevisions": 2,
  "credits.revisionWindowDays": 30,
};

async function main() {
  for (const plan of PLANS) {
    // Only create: never overwrite values the superadmin has changed.
    await prisma.plan.upsert({ where: { code: plan.code }, update: {}, create: { ...plan, priceInr: new Prisma.Decimal(plan.priceInr) } });
  }
  for (const [key, value] of Object.entries(SETTINGS)) {
    await prisma.platformSetting.upsert({ where: { key }, update: {}, create: { key, value } });
  }

  const email = (process.env.SUPERADMIN_EMAIL ?? "").trim().toLowerCase();
  if (email) {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (!existing) {
      const user = await prisma.user.create({
        data: { email, name: "Super Admin", platformRole: "SUPERADMIN", emailVerified: new Date() },
      });
      // No password is set by the seed: print a one-time link to choose it.
      const raw = randomBytes(32).toString("base64url");
      await prisma.verificationToken.create({
        data: {
          identifier: `reset-password:${user.id}`,
          token: createHash("sha256").update(raw).digest("hex"),
          expires: new Date(Date.now() + 60 * 60 * 1000),
        },
      });
      const url = new URL(`/reset-password?token=${raw}`, process.env.APP_URL ?? "http://localhost:3000");
      console.info(`Superadmin ${email} created. Set its password within 1 hour: ${url}`);
    }
  }
  console.info("Seed complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
