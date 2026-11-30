"use server";

import { revalidatePath } from "next/cache";
import { requireTenant } from "@/lib/auth/session";
import { ProfileError, updateUnitProfile } from "@/modules/settings/unit-profile";
import { LogoError, removeLogo, setLogo } from "@/modules/settings/logo";
import type { FormState } from "@/components/ui/form";

export async function saveUnitProfileAction(_: FormState, form: FormData): Promise<FormState> {
  const { db, organization, role } = await requireTenant();
  if (role !== "OWNER") return { error: "Only the unit owner can change these details." };
  const get = (k: string) => String(form.get(k) ?? "");
  try {
    await updateUnitProfile(db, organization.id, { name: get("name"), address: get("address"), city: get("city"), state: get("state"), gstin: get("gstin"), phone: get("phone"), altPhone: get("altPhone"), termsText: get("termsText"), whatsappOnStatus: form.get("whatsappOnStatus") === "on" });
  } catch (e) {
    if (e instanceof ProfileError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return { message: "Saved." };
}


export async function uploadLogoAction(_: FormState, form: FormData): Promise<FormState> {
  const { organization, role } = await requireTenant();
  if (role !== "OWNER") return { error: "Only the unit owner can change the logo." };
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
