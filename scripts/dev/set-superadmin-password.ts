/** LOCAL DEV ONLY: sets the superadmin's password from SUPERADMIN_DEV_PASSWORD in .env.local. */
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../../src/lib/auth/password";

process.loadEnvFile(".env.local");
if (process.env.NODE_ENV === "production") throw new Error("dev only");

async function main() {
  const prisma = new PrismaClient();
  const email = process.env.SUPERADMIN_EMAIL!.trim().toLowerCase();
  await prisma.user.update({
    where: { email },
    data: { passwordHash: await hashPassword(process.env.SUPERADMIN_DEV_PASSWORD!), emailVerified: new Date() },
  });
  console.info("superadmin password set for", email);
  await prisma.$disconnect();
}
main();
