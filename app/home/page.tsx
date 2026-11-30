import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/prisma";
import { requireUser } from "@/lib/auth/session";

/** Post-login router: platform admins without a unit go to /admin, everyone else to /dashboard. */
export default async function HomeRouter() {
  const user = await requireUser();
  if (user.platformRole !== "NONE") {
    const membership = await prisma.membership.findFirst({ where: { userId: user.id }, select: { id: true } });
    if (!membership) redirect("/admin");
  }
  redirect("/dashboard");
}
