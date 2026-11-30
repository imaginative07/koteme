"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { AdminError, addAdmin, markSpam, removeAdmin, setAdminAccess, unmarkSpam } from "@/modules/admin/service";

const appUrl = (path: string) => new URL(path, process.env.APP_URL ?? "http://localhost:3000").toString();
async function sa() {
  const u = await requireSuperadmin();
  return { userId: u.id, platformRole: u.platformRole };
}
function back(path: string, msg: string, kind: "error" | "ok" = "error"): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}
async function run(path: string, ok: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AdminError) back(path, e.message);
    throw e;
  }
  revalidatePath("/admin", "layout");
  back(path, ok, "ok");
}
const areas = (f: FormData) => f.getAll("areas").map(String);
/** Only return to admin pages (no open redirect). */
const safeBack = (f: FormData, fallback: string) => {
  const b = String(f.get("back") ?? "");
  return /^\/admin(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&_.-]*)?$/.test(b) ? b : fallback;
};

export async function addAdminAction(f: FormData) {
  const a = await sa();
  await run("/admin/team", "Admin added. They got an email to set their password.", () => addAdmin(a, { name: String(f.get("name") ?? ""), email: String(f.get("email") ?? ""), areas: areas(f) }, appUrl));
}
export async function setAdminAccessAction(f: FormData) {
  const a = await sa();
  await run("/admin/team", "Access updated.", () => setAdminAccess(a, String(f.get("userId") ?? ""), areas(f)));
}
export async function removeAdminAction(f: FormData) {
  const a = await sa();
  await run("/admin/team", "Admin access removed.", () => removeAdmin(a, String(f.get("userId") ?? "")));
}
export async function markSpamAction(f: FormData) {
  const a = await sa();
  const path = safeBack(f, "/admin/units");
  let n = 0;
  try {
    n = await markSpam(a, f.getAll("ids").map(String));
  } catch (e) {
    if (e instanceof AdminError) back(path, e.message);
    throw e;
  }
  revalidatePath("/admin", "layout");
  back(path, `${n} unit${n === 1 ? "" : "s"} marked as spam and suspended.`, "ok");
}
export async function unmarkSpamAction(f: FormData) {
  const a = await sa();
  await run(safeBack(f, "/admin/units"), "Unit restored.", () => unmarkSpam(a, String(f.get("id") ?? "")));
}
