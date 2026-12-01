"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import {
  InventoryError, archiveLocation, deleteCategory, recordMovement, reverseMovement, saveCategory, saveItem, saveLocation,
  setItemArchived, setMultiLocation, transferStock, type InvActor,
} from "@/modules/inventory/service";

async function actor(): Promise<InvActor> {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}
const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const go = (path: string, kind: "ok" | "error", msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`);

/** Runs a service call; known errors come back as a message on `path`, anything else is thrown. */
async function run(path: string, ok: string, fn: () => Promise<unknown>, okPath = path) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof InventoryError) go(path, "error", e.message);
    throw e;
  }
  revalidatePath("/inventory", "layout");
  revalidatePath("/dashboard");
  go(okPath, "ok", ok);
}

const itemFields = (f: FormData) => ({
  name: s(f, "name"), categoryId: s(f, "categoryId"), code: s(f, "code"), stockUnit: s(f, "stockUnit"), purchaseUnit: s(f, "purchaseUnit"),
  purchaseFactor: s(f, "purchaseFactor"), reorderLevel: s(f, "reorderLevel"), paperQuality: s(f, "paperQuality"), paperGsm: s(f, "paperGsm"),
  sheetSize: s(f, "sheetSize"), notes: s(f, "notes"),
});

export async function saveItemAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id") || null;
  let saved: { id: string } | null = null;
  try {
    saved = await saveItem(a, id, itemFields(f));
  } catch (e) {
    if (e instanceof InventoryError) go(id ? `/inventory/${id}/edit` : "/inventory/new", "error", e.message);
    throw e;
  }
  revalidatePath("/inventory", "layout");
  go(`/inventory/${saved!.id}`, "ok", id ? "Item saved." : "Item added. Enter its opening stock below.");
}

export async function archiveItemAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  const archived = s(f, "archived") === "1";
  await run(`/inventory/${id}`, archived ? "Item archived." : "Item restored.", () => setItemArchived(a, id, archived));
}

export async function movementAction(f: FormData) {
  const a = await actor();
  const itemId = s(f, "itemId");
  await run(`/inventory/${itemId}`, "Entry saved.", () =>
    recordMovement(a, {
      itemId, locationId: s(f, "locationId"), kind: s(f, "kind"), direction: s(f, "direction") || undefined, qty: s(f, "qty"),
      unit: s(f, "unit") || "stock", rate: s(f, "rate"), reason: s(f, "reason"), note: s(f, "note"),
    }),
  );
}

export async function transferAction(f: FormData) {
  const a = await actor();
  const itemId = s(f, "itemId");
  await run(`/inventory/${itemId}`, "Stock transferred.", () => transferStock(a, { itemId, fromId: s(f, "fromId"), toId: s(f, "toId"), qty: s(f, "qty"), note: s(f, "note") }));
}

export async function reverseAction(f: FormData) {
  const a = await actor();
  const itemId = s(f, "itemId");
  await run(`/inventory/${itemId}`, "Entry reversed.", () => reverseMovement(a, s(f, "movementId"), s(f, "note")));
}

export async function saveCategoryAction(f: FormData) {
  const a = await actor();
  await run("/inventory/settings", "Category saved.", () => saveCategory(a, s(f, "id") || null, { name: s(f, "name") }));
}
export async function deleteCategoryAction(f: FormData) {
  const a = await actor();
  await run("/inventory/settings", "Category removed.", () => deleteCategory(a, s(f, "id")));
}
export async function saveLocationAction(f: FormData) {
  const a = await actor();
  await run("/inventory/settings", "Store saved.", () => saveLocation(a, s(f, "id") || null, { name: s(f, "name") }));
}
export async function archiveLocationAction(f: FormData) {
  const a = await actor();
  await run("/inventory/settings", "Store removed.", () => archiveLocation(a, s(f, "id")));
}
export async function multiLocationAction(f: FormData) {
  const a = await actor();
  const on = s(f, "on") === "1";
  await run("/inventory/settings", on ? "Multiple stores turned on." : "Single store mode.", () => setMultiLocation(a, on));
}
