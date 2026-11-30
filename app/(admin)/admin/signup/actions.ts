"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { AdminError, setBlockedDomains, setSignupOpen } from "@/modules/admin/service";

async function sa() {
  const u = await requireSuperadmin();
  return { userId: u.id, platformRole: u.platformRole };
}
const back = (msg: string, kind: "ok" | "error" = "ok"): never => redirect(`/admin/signup?${kind}=${encodeURIComponent(msg)}`);

export async function setSignupOpenAction(f: FormData) {
  await setSignupOpen(await sa(), f.get("open") === "1");
  revalidatePath("/admin/signup");
  back(f.get("open") === "1" ? "Sign-up is open." : "Sign-up is closed.");
}
export async function setBlockedDomainsAction(f: FormData) {
  const a = await sa();
  let n = 0;
  try {
    n = await setBlockedDomains(a, String(f.get("domains") ?? ""));
  } catch (e) {
    if (e instanceof AdminError) back(e.message, "error");
    throw e;
  }
  revalidatePath("/admin/signup");
  back(`${n} blocked domain${n === 1 ? "" : "s"} saved.`);
}
