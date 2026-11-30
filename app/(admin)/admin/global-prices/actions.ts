"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { isPriceTable } from "@/modules/price-masters/registry";
import { priceInputFromForm } from "@/modules/price-masters/form-data";
import { deleteGlobal, PriceError, saveGlobal } from "@/modules/price-masters/service";
import type { PriceFormState } from "@/components/prices/price-form";

export async function saveGlobalPriceAction(_: PriceFormState, form: FormData): Promise<PriceFormState> {
  const user = await requireSuperadmin();
  const table = String(form.get("table") ?? "");
  if (!isPriceTable(table)) return { error: "Unknown price list." };
  const id = String(form.get("id") ?? "") || undefined;
  try {
    await saveGlobal({ userId: user.id, platformRole: user.platformRole }, table, priceInputFromForm(table, form), id);
  } catch (error) {
    if (error instanceof PriceError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/admin/global-prices/${table}`);
  redirect(`/admin/global-prices/${table}?saved=1`);
}

export async function deleteGlobalPriceAction(form: FormData) {
  const user = await requireSuperadmin();
  const table = String(form.get("table") ?? "");
  if (!isPriceTable(table)) redirect("/admin/global-prices");
  try {
    await deleteGlobal({ userId: user.id, platformRole: user.platformRole }, String(form.get("id") ?? ""));
  } catch (error) {
    if (error instanceof PriceError) redirect(`/admin/global-prices/${table}?error=${encodeURIComponent(error.message)}`);
    throw error;
  }
  revalidatePath(`/admin/global-prices/${table}`);
  redirect(`/admin/global-prices/${table}?removed=1`);
}
