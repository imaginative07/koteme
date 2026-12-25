"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { isVisiblePriceTable } from "@/modules/price-masters/registry";
import { priceInputFromForm } from "@/modules/price-masters/form-data";
import { deleteUnitRow, PriceError, saveUnitRow } from "@/modules/price-masters/service";
import type { PriceFormState } from "@/components/prices/price-form";
import type { InlineResult } from "@/components/prices/price-editor";

async function actor() {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}

export async function saveUnitPriceAction(_: PriceFormState, form: FormData): Promise<PriceFormState> {
  const table = String(form.get("table") ?? "");
  if (!isVisiblePriceTable(table)) return { error: "Unknown price list." };
  const id = String(form.get("id") ?? "") || undefined;
  try {
    await saveUnitRow(await actor(), table, priceInputFromForm(table, form), id);
  } catch (error) {
    if (error instanceof PriceError) return { error: error.message, fieldErrors: error.fieldErrors };
    throw error;
  }
  revalidatePath(`/price-masters/${table}`);
  redirect(`/price-masters/${table}?saved=1`);
}

/** In-place edit on the list: saves without leaving the page (the page data refreshes). */
export async function saveUnitPriceInlineAction(form: FormData): Promise<InlineResult> {
  const table = String(form.get("table") ?? "");
  if (!isVisiblePriceTable(table)) return { ok: false, error: "Unknown price list." };
  const id = String(form.get("id") ?? "") || undefined;
  try {
    await saveUnitRow(await actor(), table, priceInputFromForm(table, form), id);
  } catch (error) {
    if (error instanceof PriceError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath(`/price-masters/${table}`);
  return { ok: true };
}

/** "Back to standard" (own price on a standard row) or Delete (row only this unit has). */
export async function removeUnitPriceInlineAction(form: FormData): Promise<InlineResult> {
  const table = String(form.get("table") ?? "");
  if (!isVisiblePriceTable(table)) return { ok: false, error: "Unknown price list." };
  try {
    await deleteUnitRow(await actor(), String(form.get("id") ?? ""));
  } catch (error) {
    if (error instanceof PriceError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath(`/price-masters/${table}`);
  return { ok: true };
}
