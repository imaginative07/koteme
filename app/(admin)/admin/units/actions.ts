"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { AdminError } from "@/modules/admin/service";
import type { LinkState, RemoveState } from "@/components/admin/business-forms";
import { createBusiness, ownerSetPasswordLink, releaseStaff, removeBusiness, restoreBusiness, updateBusiness, verifyUser } from "@/modules/admin/businesses";

const appUrl = (path: string) => new URL(path, process.env.APP_URL ?? "http://localhost:3000").toString();
const field = (f: FormData, name: string) => String(f.get(name) ?? "");
async function sa() {
  const u = await requireSuperadmin();
  return { userId: u.id, platformRole: u.platformRole };
}
function back(path: string, msg: string, kind: "error" | "ok" = "error"): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);
}
/** Only return to admin pages (no open redirect). */
const safeBack = (f: FormData, fallback: string) => {
  const b = field(f, "back");
  return /^\/admin(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&_.-]*)?$/.test(b) ? b : fallback;
};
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


export async function createBusinessAction(_: LinkState, f: FormData): Promise<LinkState> {
  const a = await sa();
  try {
    const r = await createBusiness(a, {
      ownerName: field(f, "ownerName"),
      email: field(f, "email"),
      phone: field(f, "phone"),
      unitName: field(f, "unitName"),
      city: field(f, "city"),
      state: field(f, "state"),
    }, appUrl);
    revalidatePath("/admin", "layout");
    return { link: r.setPasswordLink, emailed: r.emailed, organizationId: r.organizationId, email: r.ownerEmail };
  } catch (e) {
    if (e instanceof AdminError) return { error: e.message };
    throw e;
  }
}

export async function ownerLinkAction(_: LinkState, f: FormData): Promise<LinkState> {
  const a = await sa();
  try {
    return { link: await ownerSetPasswordLink(a, field(f, "organizationId"), appUrl) };
  } catch (e) {
    if (e instanceof AdminError) return { error: e.message };
    throw e;
  }
}

export async function updateBusinessAction(f: FormData) {
  const a = await sa();
  const id = field(f, "organizationId");
  const path = `/admin/units/${encodeURIComponent(id)}`;
  let emailChanged = false;
  try {
    emailChanged = (await updateBusiness(a, id, {
      unitName: field(f, "unitName"),
      phone: field(f, "phone"),
      city: field(f, "city"),
      state: field(f, "state"),
      ownerName: field(f, "ownerName"),
      email: field(f, "email"),
    })).emailChanged;
  } catch (e) {
    if (e instanceof AdminError) back(path, e.message);
    throw e;
  }
  revalidatePath("/admin", "layout");
  back(path, emailChanged ? "Saved. The owner's email changed: they were signed out and now log in with the new email." : "Saved.", "ok");
}

export async function removeBusinessAction(_: RemoveState, f: FormData): Promise<RemoveState> {
  const a = await sa();
  try {
    await removeBusiness(a, field(f, "organizationId"), field(f, "confirm"));
  } catch (e) {
    if (e instanceof AdminError) return { error: e.message };
    throw e;
  }
  revalidatePath("/admin", "layout");
  back("/admin/units?show=removed", "Business removed. Its people cannot log in. Restore it from this list any time.", "ok");
}

export async function restoreBusinessAction(f: FormData) {
  const a = await sa();
  const id = field(f, "organizationId");
  await run(`/admin/units/${encodeURIComponent(id)}`, "Business restored. Its people can log in again.", () => restoreBusiness(a, id));
}

export async function verifyUserAction(f: FormData) {
  const a = await sa();
  await run(safeBack(f, "/admin/users"), "Email marked as confirmed. The account can log in now.", () => verifyUser(a, field(f, "userId")));
}

export async function releaseStaffAction(f: FormData) {
  const a = await sa();
  const id = field(f, "organizationId");
  const path = `/admin/units/${encodeURIComponent(id)}`;
  let released: Awaited<ReturnType<typeof releaseStaff>>;
  try {
    released = await releaseStaff(a, id, field(f, "membershipId"));
  } catch (e) {
    if (e instanceof AdminError) back(path, e.message);
    throw e;
  }
  revalidatePath("/admin", "layout");
  const next = !released.needsPassword ? "" : " They must first use “Forgot password?” on the log in page to set their own password.";
  const now = released.otherUnits > 0 ? " They still belong to another unit." : released.free ? " They can now join another unit or create their own." : "";
  back(path, `${released.name} was released.${now}${next}`, "ok");
}
