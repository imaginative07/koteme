"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { InventoryError, type InvActor } from "@/modules/inventory/service";
import { cancelCount, postCount, saveCountLines, startCount } from "@/modules/inventory/counts";
import { importItems, setInventorySettings } from "@/modules/inventory/import-export";
import { loadSampleItems, removeSampleItems } from "@/modules/inventory/samples";

async function actor(): Promise<InvActor> {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}
const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const go = (path: string, kind: "ok" | "error", msg: string): never => redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);

async function run(path: string, ok: string, fn: () => Promise<unknown>, okPath?: (r: unknown) => string) {
  let r: unknown;
  try {
    r = await fn();
  } catch (e) {
    if (e instanceof InventoryError) go(path, "error", e.message);
    throw e;
  }
  revalidatePath("/inventory", "layout");
  revalidatePath("/dashboard");
  go(okPath ? okPath(r) : path, "ok", ok);
}

export async function startCountAction(f: FormData) {
  const a = await actor();
  await run("/inventory/counts", "Count started. Enter what you find on the shelves.", () => startCount(a, { locationId: s(f, "locationId"), note: s(f, "note") }), (c) => `/inventory/counts/${(c as { id: string }).id}`);
}

/**
 * Count sheet inputs are named c:<itemId> with the value shown when the page loaded in o:<itemId>.
 * Only CHANGED rows are sent, so two people counting different shelves do not erase each other's lines.
 * Blank (changed to blank) = remove that count. "post" also posts the count.
 */
export async function saveCountAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  const lines = [...f.entries()]
    .filter(([k]) => k.startsWith("c:"))
    .map(([k, v]) => ({ itemId: k.slice(2), counted: String(v).trim() }))
    .filter((l) => l.counted !== String(f.get(`o:${l.itemId}`) ?? "").trim());
  const andPost = s(f, "post") === "1";
  await run(`/inventory/counts/${id}`, andPost ? "Count posted. Differences were adjusted." : "Counts saved.", async () => {
    await saveCountLines(a, id, lines);
    if (andPost) await postCount(a, id);
  });
}

export async function cancelCountAction(f: FormData) {
  const a = await actor();
  const id = s(f, "id");
  await run(`/inventory/counts/${id}`, "Count cancelled.", () => cancelCount(a, id));
}

export async function settingsAction(f: FormData) {
  const a = await actor();
  await run("/inventory/settings", "Settings saved.", () => setInventorySettings(a, { wastagePct: s(f, "wastagePct"), lowStockEmail: f.get("lowStockEmail") === "on" }));
}

export async function importAction(_: unknown, f: FormData): Promise<{ error?: string; errors?: string[]; more?: number }> {
  const a = await actor();
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file." };
  if (file.size > 1_000_000) return { error: "The file is too large (1 MB max)." };
  let r;
  try {
    r = await importItems(a, await file.text());
  } catch (e) {
    if (e instanceof InventoryError) return { error: e.message };
    throw e;
  }
  if (r.errors.length) return { error: "Nothing was imported. Fix these rows and upload again:", errors: r.errors, more: r.moreErrors };
  revalidatePath("/inventory", "layout");
  go("/inventory", "ok", `${r.created} item${r.created === 1 ? "" : "s"} imported.`);
  return {};
}

export async function loadSamplesAction() {
  const a = await actor();
  await run("/inventory", "10 sample items added. Try them out, then remove them when you add your own stock.", () => loadSampleItems(a));
}

export async function removeSamplesAction() {
  const a = await actor();
  let r: { removed: number; kept: number };
  try {
    r = await removeSampleItems(a);
  } catch (e) {
    if (e instanceof InventoryError) go("/inventory", "error", e.message);
    throw e;
  }
  revalidatePath("/inventory", "layout");
  revalidatePath("/dashboard");
  go("/inventory", "ok", r.kept ? `${r.removed} sample item(s) removed; ${r.kept} kept because they were already used.` : "Sample items removed.");
}
