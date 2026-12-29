"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { CustomerError, createCustomer, deleteCustomer, updateCustomer } from "@/modules/customers/service";
import { checkCustomerImport, importCustomers, type RowCheck } from "@/modules/customers/import";
import type { ImportRow } from "@/modules/customers/import-sheet";
import { JobError } from "@/modules/jobs/service";
import { bulkJobs, type BulkJobOp, type BulkOutcome } from "@/modules/jobs/bulk";
import type { FormState } from "@/components/ui/form";

const fields = (f: FormData) => ({
  companyName: String(f.get("companyName") ?? ""),
  contactPerson: String(f.get("contactPerson") ?? ""),
  mobile: String(f.get("mobile") ?? ""),
  taxNumber: String(f.get("taxNumber") ?? ""),
  email: String(f.get("email") ?? ""),
  address: String(f.get("address") ?? ""),
});

export async function saveCustomerAction(_: FormState, form: FormData): Promise<FormState> {
  const { db, can } = await requireTenantWith();
  if (!can("customers.edit")) return { error: "You do not have permission to add or edit customers." };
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
  const { db, can } = await requireTenantWith();
  const id = String(form.get("id") ?? "");
  if (!can("customers.delete")) redirect(`/customers/${id}?error=${encodeURIComponent("You do not have permission to remove customers.")}`);
  try {
    await deleteCustomer(db, id);
  } catch (e) {
    if (e instanceof CustomerError) redirect(`/customers?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath("/customers");
  redirect("/customers?deleted=1");
}

export type BulkJobsResult = { error: string } | { outcomes: BulkOutcome[] };

/** Customer page: one action on several of this customer's jobs. Each action needs its own permission. */
export async function bulkJobsAction(input: { customerId: string; ids: string[] } & BulkJobOp): Promise<BulkJobsResult> {
  const { db, user, organization, can } = await requireTenantWith();
  if (!can("jobs.view")) return { error: "You do not have permission to see jobs." };
  if (input.op === "paid" && !(can("jobs.payments") && can("jobs.money"))) return { error: "You do not have permission to record payments." };
  if (input.op === "status" && !can("jobs.edit")) return { error: "You do not have permission to change job status." };
  if (input.op === "delete" && !can("jobs.delete")) return { error: "You do not have permission to remove jobs." };
  if (!["paid", "status", "delete"].includes(input.op)) return { error: "Unknown action." };
  try {
    const outcomes = await bulkJobs(db, { organizationId: organization.id, userId: user.id }, input);
    revalidatePath(`/customers/${input.customerId}`);
    revalidatePath("/jobs");
    return { outcomes };
  } catch (e) {
    if (e instanceof JobError) return { error: e.message };
    throw e;
  }
}

const NO_IMPORT = "You do not have permission to add customers.";

/** Import review: says for every row whether it is ready, a possible duplicate or has a problem. Saves nothing. */
export async function checkImportAction(rows: ImportRow[]): Promise<{ error: string } | { checks: RowCheck[] }> {
  const { db, can } = await requireTenantWith();
  if (!can("customers.edit")) return { error: NO_IMPORT };
  try {
    return { checks: await checkCustomerImport(db, rows) };
  } catch (e) {
    if (e instanceof CustomerError) return { error: e.message };
    throw e;
  }
}

/** Adds the ready rows, and the possible duplicates the person ticked. */
export async function importCustomersAction(rows: ImportRow[], addAnyway: number[]): Promise<{ error: string } | { added: number; leftOut: RowCheck[] }> {
  const { db, can } = await requireTenantWith();
  if (!can("customers.edit")) return { error: NO_IMPORT };
  try {
    const result = await importCustomers(db, rows, addAnyway);
    revalidatePath("/customers");
    return result;
  } catch (e) {
    if (e instanceof CustomerError) return { error: e.message };
    throw e;
  }
}
