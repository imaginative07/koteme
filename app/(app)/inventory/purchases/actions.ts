"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { InventoryError, type InvActor } from "@/modules/inventory/service";
import { addPayment, cancelPurchase, deletePayment, postPurchase, savePurchase, saveSupplier, setSupplierArchived } from "@/modules/inventory/purchases";

async function actor(): Promise<InvActor> {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}
const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const go = (path: string, kind: "ok" | "error", msg: string): never => redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);

function refresh() {
  revalidatePath("/inventory", "layout");
  revalidatePath("/dashboard");
}

/** Bill form (client component) posts the whole bill as JSON; errors come back as state, success redirects. */
export async function savePurchaseAction(_: { error?: string } | undefined, f: FormData): Promise<{ error?: string }> {
  const a = await actor();
  const id = s(f, "id") || null;
  const andPost = s(f, "post") === "1";
  let saved: { id: string };
  try {
    const payload = JSON.parse(s(f, "payload") || "{}");
    saved = await savePurchase(a, id, payload, { post: andPost });
  } catch (e) {
    if (e instanceof InventoryError) return { error: e.message };
    if (e instanceof SyntaxError) return { error: "Could not read the bill. Reload and try again." };
    throw e;
  }
  refresh();
  go(`/inventory/purchases/${saved.id}`, "ok", andPost ? "Bill posted. Stock added." : "Draft saved.");
  return {};
}

async function run(path: string, ok: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof InventoryError) go(path, "error", e.message);
    throw e;
  }
  refresh();
  go(path, "ok", ok);
}

export async function postPurchaseAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  await run(`/inventory/purchases/${id}`, "Bill posted. Stock added.", () => postPurchase(a, id));
}
export async function cancelPurchaseAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  await run(`/inventory/purchases/${id}`, "Bill cancelled.", () => cancelPurchase(a, id));
}
export async function addPaymentAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  await run(`/inventory/purchases/${id}`, "Payment recorded.", () => addPayment(a, id, { amount: s(f, "amount"), paidOn: s(f, "paidOn"), mode: s(f, "mode"), note: s(f, "note") }));
}
export async function deletePaymentAction(f: FormData) {
  const a = await actor();
  const id = s(f, "purchaseId");
  await run(`/inventory/purchases/${id}`, "Payment removed.", () => deletePayment(a, s(f, "paymentId")));
}

const supplierFields = (f: FormData) => ({
  name: s(f, "name"), contactPerson: s(f, "contactPerson"), phone: s(f, "phone"), email: s(f, "email"), gstin: s(f, "gstin"), address: s(f, "address"), notes: s(f, "notes"),
});
export async function saveSupplierAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id") || null;
  const back = id ? `/inventory/suppliers/${id}` : "/inventory/suppliers";
  await run(back, id ? "Supplier saved." : "Supplier added.", () => saveSupplier(a, id, supplierFields(f)));
}
export async function archiveSupplierAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  const archived = s(f, "archived") === "1";
  await run(`/inventory/suppliers/${id}`, archived ? "Supplier archived." : "Supplier restored.", () => setSupplierArchived(a, id, archived));
}
