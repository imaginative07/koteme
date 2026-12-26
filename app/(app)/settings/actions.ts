"use server";

import { revalidatePath } from "next/cache";
import { signOut } from "@/lib/auth/auth";
import { requireTenant, requireTenantWith } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import { changePassword } from "@/modules/accounts/accounts";
import { ProfileError, updateUnitProfile } from "@/modules/settings/unit-profile";
import { LogoError, removeLogo, setLogo } from "@/modules/settings/logo";
import type { FormState } from "@/components/ui/form";

export async function saveUnitProfileAction(_: FormState, form: FormData): Promise<FormState> {
  const { db, organization, role, can } = await requireTenantWith();
  if (!can("settings.edit")) return { error: "You do not have permission to change these details." };
  const get = (k: string) => String(form.get(k) ?? "");
  try {
    await updateUnitProfile(db, organization.id, { name: get("name"), address: get("address"), city: get("city"), state: get("state"), gstin: get("gstin"), phone: get("phone"), altPhone: get("altPhone"), termsText: get("termsText"),
      // Automatic WhatsApp on job status uses the shared number and the unit's daily limit: owner only.
      whatsappOnStatus: role === "OWNER" ? form.get("whatsappOnStatus") === "on" : undefined });
  } catch (e) {
    if (e instanceof ProfileError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return { message: "Saved." };
}


export async function uploadLogoAction(_: FormState, form: FormData): Promise<FormState> {
  const { organization, can } = await requireTenantWith();
  if (!can("settings.edit")) return { error: "You do not have permission to change the logo." };
  const remove = form.get("remove") === "1";
  const file = form.get("logo");
  if (!remove && !(file instanceof File)) return { error: "Choose an image file." };
  try {
    if (remove) await removeLogo(organization.id);
    else await setLogo(organization.id, new Uint8Array(await (file as File).arrayBuffer()));
  } catch (e) {
    if (e instanceof LogoError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return { message: remove ? "Logo removed." : "Logo saved." };
}

/** Every unit member may change their own password (no settings permission needed). */
export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const { user } = await requireTenant();
  const get = (k: string) => String(form.get(k) ?? "");
  if (get("password") !== get("confirm")) return { error: "The new passwords do not match." };
  // Stops guessing the current password from a session left open.
  if (!rateLimit(`change-password:${user.id}`, 10, 15 * 60 * 1000)) return { error: "Too many attempts. Try again in a few minutes." };
  const result = await changePassword(user.id, get("current"), get("password"));
  if (!result.ok) return { error: result.error };
  // Every session just ended; this also clears the cookie on this device.
  await signOut({ redirectTo: "/login?reset=1" });
}
