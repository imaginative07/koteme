"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperadmin } from "@/lib/auth/session";
import { isVisiblePriceTable } from "@/modules/price-masters/registry";
import { priceInputFromForm } from "@/modules/price-masters/form-data";
import { deleteGlobal, PriceError, saveGlobal } from "@/modules/price-masters/service";
import type { PriceFormState } from "@/components/prices/price-form";
import type { InlineResult } from "@/components/prices/price-editor";

export async function saveGlobalPriceAction(_: PriceFormState, form: FormData): Promise<PriceFormState> {
  const user = await requireSuperadmin();
  const table = String(form.get("table") ?? "");
  if (!isVisiblePriceTable(table)) return { error: "Unknown price list." };
  const id = String(form.get("id") ?? "") || undefined;
  try {
    await saveGlobal({ userId: user.id, platformRole: user.platformRole }, table, priceInputFromForm(table, form), id);
  } catch (error) {
    if (error instanceof PriceError) return { error: error.message, fieldErrors: error.fieldErrors };
    throw error;
  }
  revalidatePath(`/admin/global-prices/${table}`);
  redirect(`/admin/global-prices/${table}?saved=1`);
}

export async function saveGlobalPriceInlineAction(form: FormData): Promise<InlineResult> {
  const user = await requireSuperadmin();
  const table = String(form.get("table") ?? "");
  if (!isVisiblePriceTable(table)) return { ok: false, error: "Unknown price list." };
  const id = String(form.get("id") ?? "") || undefined;
  try {
    await saveGlobal({ userId: user.id, platformRole: user.platformRole }, table, priceInputFromForm(table, form), id);
  } catch (error) {
    if (error instanceof PriceError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath(`/admin/global-prices/${table}`);
  return { ok: true };
}

export async function deleteGlobalPriceInlineAction(form: FormData): Promise<InlineResult> {
  const user = await requireSuperadmin();
  const table = String(form.get("table") ?? "");
  if (!isVisiblePriceTable(table)) return { ok: false, error: "Unknown price list." };
  try {
    await deleteGlobal({ userId: user.id, platformRole: user.platformRole }, String(form.get("id") ?? ""));
  } catch (error) {
    if (error instanceof PriceError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath(`/admin/global-prices/${table}`);
  return { ok: true };
}
