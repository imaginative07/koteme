import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/permissions";
import { sendEmail } from "@/lib/notify/email";
import { D, InventoryError, defaultLocationId, inventoryEnabled, itemSchema, lockItem, need, post, stockStatus, write, type InvActor } from "./service";

/**
 * Item CSV import, unit inventory settings and the daily low-stock email (phase 5).
 *
 * Import: all-or-nothing. Every row is validated first (same rules as the item form); any error →
 * nothing is created and the errors are listed by row. Unknown categories are created. A row whose
 * item name already exists is an error (import never overwrites). Opening qty / rate become an
 * OPENING movement (needs inventory.stock_in as well as inventory.items).
 */

export const IMPORT_COLUMNS = ["name", "category", "code", "stock unit", "pack name", "pack size", "reorder level", "paper quality", "gsm", "sheet size", "opening qty", "opening rate"] as const;
const MAX_ROWS = 500;

/** RFC 4180 CSV parser (quotes, doubled quotes, CR/LF), tolerant of a UTF-8 BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export function importTemplate(): string {
  return "﻿" + IMPORT_COLUMNS.join(",") + "\r\n" + "Art paper 130 GSM 23X36,Paper,AP130,sheet,ream,500,1000,Art paper,130,23X36,2000,1.20\r\n" + "Cyan ink,Ink,,kg,,,2,,,,5,950\r\n";
}

export async function importItems(actor: InvActor, csvText: string) {
  need(actor, "inventory.items");
  if (csvText.length > 1_000_000) throw new InventoryError("The file is too large (1 MB max).");
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw new InventoryError("The file has no item rows. Use the template.");
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: (typeof IMPORT_COLUMNS)[number]) => head.indexOf(name);
  if (col("name") < 0 || col("category") < 0 || col("stock unit") < 0) throw new InventoryError("The first row must have the columns name, category and stock unit (download the template).");
  const body = rows.slice(1);
  if (body.length > MAX_ROWS) throw new InventoryError(`At most ${MAX_ROWS} items per file.`);
  const get = (r: string[], name: (typeof IMPORT_COLUMNS)[number]) => (col(name) >= 0 ? (r[col(name)] ?? "").trim() : "");

  const errors: string[] = [];
  const seen = new Set<string>();
  const parsed = body.map((r, i) => {
    const line = i + 2;
    const category = get(r, "category");
    const data = itemSchema.omit({ categoryId: true }).safeParse({
      name: get(r, "name"), code: get(r, "code"), stockUnit: get(r, "stock unit"), purchaseUnit: get(r, "pack name"),
      purchaseFactor: get(r, "pack size"), reorderLevel: get(r, "reorder level"), paperQuality: get(r, "paper quality"),
      paperGsm: get(r, "gsm"), sheetSize: get(r, "sheet size"),
    });
    const openingQty = get(r, "opening qty");
    const openingRate = get(r, "opening rate");
    if (!data.success) errors.push(`Row ${line}: ${data.error.issues[0]?.message}`);
    if (!category || category.length > 60) errors.push(`Row ${line}: category is required (max 60 characters)`);
    if (openingQty && !/^\d{1,9}(\.\d{1,3})?$/.test(openingQty)) errors.push(`Row ${line}: opening qty must be a number`);
    if (openingRate && !/^\d{1,9}(\.\d{1,4})?$/.test(openingRate)) errors.push(`Row ${line}: opening rate must be a number`);
    if (openingRate && !(Number(openingQty) > 0)) errors.push(`Row ${line}: an opening rate needs an opening qty`);
    const key = (data.success ? data.data.name : get(r, "name")).toLowerCase();
    if (key && seen.has(key)) errors.push(`Row ${line}: “${get(r, "name")}” appears twice in the file`);
    seen.add(key);
    return data.success ? { line, category, data: data.data, openingQty, openingRate } : null;
  });
  const withOpening = parsed.some((p) => p && p.openingQty && Number(p.openingQty) > 0);
  if (withOpening) need(actor, "inventory.stock_in");
  if (errors.length) return { created: 0, errors: errors.slice(0, 50), moreErrors: Math.max(0, errors.length - 50) };

  return write(actor, async (tx) => {
    const org = actor.organizationId;
    const existing = await tx.inventoryItem.findMany({ where: { organizationId: org, name: { in: parsed.map((p) => p!.data.name) } }, select: { name: true } });
    if (existing.length) {
      return { created: 0, errors: existing.slice(0, 50).map((e) => `“${e.name}” already exists — import never overwrites; remove it from the file or rename it`), moreErrors: Math.max(0, existing.length - 50) };
    }
    const cats = new Map((await tx.inventoryCategory.findMany({ where: { organizationId: org } })).map((c) => [c.name.toLowerCase(), c.id]));
    const locationId = await defaultLocationId(tx, org);
    for (const p of parsed) {
      const key = p!.category.toLowerCase();
      if (!cats.has(key)) cats.set(key, (await tx.inventoryCategory.create({ data: { organizationId: org, name: p!.category, sortOrder: 100 } })).id);
    }
    for (const p of parsed) {
      const item = await tx.inventoryItem.create({ data: { ...p!.data, organizationId: org, categoryId: cats.get(p!.category.toLowerCase())! } });
      if (p!.openingQty && Number(p!.openingQty) > 0) {
        await lockItem(tx, org, item.id);
        await post(tx, actor, [{ itemId: item.id, locationId, type: "OPENING", qty: D(p!.openingQty), unitCost: p!.openingRate ? D(p!.openingRate) : null, note: "CSV import" }]);
      }
    }
    return { created: parsed.length, errors: [] as string[], moreErrors: 0 };
  }, { timeoutMs: 120_000 }).catch((e) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new InventoryError("Two items or categories ended up with the same name. Check the file and try again.");
    throw e;
  });
}

// ---------------------------------------------------------------- unit settings

export async function setInventorySettings(actor: InvActor, input: { wastagePct?: string; lowStockEmail?: boolean }) {
  if (!can(actor, "settings.edit")) throw new InventoryError("You do not have permission to change unit settings.");
  const pct = input.wastagePct === undefined ? undefined : input.wastagePct.trim();
  if (pct !== undefined && (!/^\d{1,2}(\.\d{1,2})?$/.test(pct) || Number(pct) > 50)) throw new InventoryError("Wastage must be between 0 and 50 %.");
  await write(actor, (tx) =>
    tx.organization.update({
      where: { id: actor.organizationId },
      data: { ...(pct !== undefined ? { inventoryWastagePct: D(pct) } : {}), ...(input.lowStockEmail !== undefined ? { inventoryLowStockEmail: input.lowStockEmail } : {}) },
    }),
  );
}

// ---------------------------------------------------------------- daily low-stock email

const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

/**
 * Sends the owner(s) of one unit a list of out-of-stock / low items, at most once per IST day
 * (claimed with a conditional update before sending). Returns what happened.
 */
export async function sendLowStockDigest(organizationId: string, now = new Date()) {
  const today = istDay(now);
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, status: true, spamAt: true, isArchive: true, inventoryLowStockEmail: true, inventoryLowStockEmailedOn: true } });
  if (!org || org.status !== "ACTIVE" || org.spamAt || org.isArchive || !org.inventoryLowStockEmail) return "off" as const;
  if (!(await inventoryEnabled(organizationId, now))) return "plan" as const;
  const [items, sums] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { organizationId, archivedAt: null }, select: { id: true, name: true, stockUnit: true, reorderLevel: true } }),
    prisma.stockBalance.groupBy({ by: ["itemId"], where: { organizationId }, _sum: { qty: true } }),
  ]);
  const q = new Map(sums.map((s) => [s.itemId, D(s._sum.qty ?? 0)]));
  const flagged = items
    .map((i) => ({ ...i, qty: q.get(i.id) ?? D(0) }))
    .map((i) => ({ ...i, status: stockStatus(i.qty, D(i.reorderLevel)) }))
    .filter((i) => i.status !== "ok")
    .sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === "empty" ? -1 : 1));
  if (!flagged.length) return "nothing" as const;
  const claimed = await prisma.organization.updateMany({
    where: { id: organizationId, OR: [{ inventoryLowStockEmailedOn: null }, { inventoryLowStockEmailedOn: { lt: new Date(`${today}T00:00:00Z`) } }] },
    data: { inventoryLowStockEmailedOn: new Date(`${today}T00:00:00Z`) },
  });
  if (claimed.count !== 1) return "already" as const;
  const owners = await prisma.membership.findMany({ where: { organizationId, role: "OWNER" }, select: { user: { select: { email: true } } } });
  const fmt = (d: Prisma.Decimal) => Number(d).toLocaleString("en-IN", { maximumFractionDigits: 3 });
  const lines = flagged.slice(0, 100).map((i) => `- ${i.name}: ${fmt(i.qty)} ${i.stockUnit}${i.status === "empty" ? " (OUT OF STOCK)" : ` (reorder at ${fmt(D(i.reorderLevel))})`}`);
  const appUrl = new URL("/inventory?status=empty", process.env.APP_URL ?? "http://localhost:3000").toString();
  for (const o of owners) {
    if (!o.user.email) continue;
    await sendEmail({
      to: o.user.email,
      subject: `${org.name}: ${flagged.filter((i) => i.status === "empty").length} out of stock, ${flagged.filter((i) => i.status === "low").length} running low`,
      text: `Stock that needs attention today:\n\n${lines.join("\n")}${flagged.length > 100 ? `\n…and ${flagged.length - 100} more` : ""}\n\nOpen inventory: ${appUrl}\n\nTurn this email off in Inventory → Categories & stores.`,
    });
  }
  return "sent" as const;
}

/** Whether the actor may download the item import template / use import (for the UI). */
export const canImport = (actor: InvActor) => can(actor, "inventory.items");
