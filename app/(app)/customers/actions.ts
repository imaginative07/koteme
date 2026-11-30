"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { CustomerError, createCustomer, deleteCustomer, updateCustomer } from "@/modules/customers/service";
import type { FormState } from "@/components/ui/form";

const fields = (f: FormData) => ({
  companyName: String(f.get("companyName") ?? ""),
  contactPerson: String(f.get("contactPerson") ?? ""),
  mobile: String(f.get("mobile") ?? ""),
  whatsapp: String(f.get("whatsapp") ?? ""),
  email: String(f.get("email") ?? ""),
  address: String(f.get("address") ?? ""),
});

export async function saveCustomerAction(_: FormState, form: FormData): Promise<FormState> {
  const { db } = await requireTenant();
  const id = String(form.get("id") ?? "");
  try {
    if (id) await updateCustomer(db, id, fields(form));
    else await createCustomer(db, fields(form));
  } catch (e) {
    if (e instanceof CustomerError) return { error: e.message };
    throw e;
  }
  revalidatePath("/customers");
  redirect("/customers?saved=1");
}

export async function deleteCustomerAction(form: FormData) {
  const { db, role } = await requireTenant();
  const id = String(form.get("id") ?? "");
  if (role !== "OWNER") redirect(`/customers/${id}?error=${encodeURIComponent("Only the owner can delete customers")}`);
  try {
    await deleteCustomer(db, id);
  } catch (e) {
    if (e instanceof CustomerError) redirect(`/customers?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath("/customers");
  redirect("/customers?deleted=1");
}
