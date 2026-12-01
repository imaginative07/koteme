"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { isPriceTable } from "@/modules/price-masters/registry";
import { priceInputFromForm } from "@/modules/price-masters/form-data";
import { deleteUnitRow, PriceError, saveUnitRow } from "@/modules/price-masters/service";
import type { PriceFormState } from "@/components/prices/price-form";

async function actor() {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}

export async function saveUnitPriceAction(_: PriceFormState, form: FormData): Promise<PriceFormState> {
  const table = String(form.get("table") ?? "");
  if (!isPriceTable(table)) return { error: "Unknown price list." };
  const id = String(form.get("id") ?? "") || undefined;
  try {
    await saveUnitRow(await actor(), table, priceInputFromForm(table, form), id);
  } catch (error) {
    if (error instanceof PriceError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/price-masters/${table}`);
  redirect(`/price-masters/${table}?saved=1`);
}

export async function removeUnitPriceAction(form: FormData) {
  const table = String(form.get("table") ?? "");
  const id = String(form.get("id") ?? "");
  if (!isPriceTable(table)) redirect("/price-masters");
  try {
    await deleteUnitRow(await actor(), id);
  } catch (error) {
    if (error instanceof PriceError) redirect(`/price-masters/${table}?error=${encodeURIComponent(error.message)}`);
    throw error;
  }
  revalidatePath(`/price-masters/${table}`);
  redirect(`/price-masters/${table}?removed=1`);
}
