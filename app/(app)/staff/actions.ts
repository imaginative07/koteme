"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import type { AddStaffState } from "@/components/staff/add-staff-form";
import { StaffError, StaffInputError, addStaff, createInvite, removeStaff, revokeInvite, setStaffPermissions } from "@/modules/staff/service";

async function owner() {
  const { user, organization, role } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role };
}
const back = (msg: string, kind: "error" | "ok" = "error") => redirect(`/staff?${kind}=${encodeURIComponent(msg)}`);

export async function addStaffAction(_: AddStaffState, form: FormData): Promise<AddStaffState> {
  const o = await owner();
  if (!rateLimit(`staff-add:${o.organizationId}`, 20, 60 * 60 * 1000)) return { error: "Too many tries this hour. Please try again later." };
  const text = (key: string) => String(form.get(key) ?? "");
  try {
    const added = await addStaff(o, { name: text("name"), email: text("email"), phone: text("phone"), password: text("password") });
    revalidatePath("/staff");
    return { message: `${added.name} was added and can log in now.` };
  } catch (e) {
    if (e instanceof StaffInputError) return { error: e.message, fieldErrors: e.fields };
    if (e instanceof StaffError) return { error: e.message };
    throw e;
  }
}
export async function inviteAction(form: FormData) {
  const o = await owner();
  if (!rateLimit(`invite:${o.organizationId}`, 20, 60 * 60 * 1000)) back("Too many invites this hour.");
  try {
    await createInvite(o, String(form.get("email") ?? ""));
  } catch (e) {
    if (e instanceof StaffError) back(e.message);
    throw e;
  }
  revalidatePath("/staff");
  back("Invite sent.", "ok");
}
export async function revokeInviteAction(form: FormData) {
  try {
    await revokeInvite(await owner(), String(form.get("id") ?? ""));
  } catch (e) {
    if (e instanceof StaffError) back(e.message);
    throw e;
  }
  revalidatePath("/staff");
  back("Invite cancelled.", "ok");
}
export async function removeStaffAction(form: FormData) {
  try {
    await removeStaff(await owner(), String(form.get("id") ?? ""));
  } catch (e) {
    if (e instanceof StaffError) back(e.message);
    throw e;
  }
  revalidatePath("/staff");
  back("Staff member removed and signed out.", "ok");
}
export async function permissionsAction(form: FormData) {
  try {
    await setStaffPermissions(await owner(), String(form.get("id") ?? ""), form.getAll("perm").map(String));
  } catch (e) {
    if (e instanceof StaffError) back(e.message);
    throw e;
  }
  revalidatePath("/staff");
  back("Permissions saved.", "ok");
}
