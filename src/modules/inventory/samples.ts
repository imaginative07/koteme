import { prisma } from "@/lib/db/prisma";
import { D, InventoryError, defaultLocationId, lockItem, need, post, write, type InvActor } from "./service";

/**
 * Sample items so a unit can try inventory (owner request 2026-12-01). Only on an inventory with no
 * items. Names end in "(sample)" so the unit's own items with the real names can be added later; they are
 * flagged isSample (never auto-issued to jobs: no fake stock/costs on real jobs). Removing samples keeps the
 * append-only ledger: a never-used sample gets a REVERSAL of its opening stock and is archived; a sample
 * already used (issued, sold, counted…) is left as it is and reported.
 */

type Sample = { name: string; category: string; stockUnit: string; purchaseUnit?: string; factor?: string; reorder: string; qty: string; rate: string; paper?: [string, number, string] };

export const SAMPLES: Sample[] = [
  { name: "Art paper 130 GSM 23X36", category: "Paper", stockUnit: "sheet", purchaseUnit: "ream", factor: "500", reorder: "1000", qty: "3000", rate: "4.20", paper: ["Art paper", 130, "23X36"] },
  { name: "Art paper 170 GSM 23X36", category: "Paper", stockUnit: "sheet", purchaseUnit: "ream", factor: "500", reorder: "500", qty: "1500", rate: "5.40", paper: ["Art paper", 170, "23X36"] },
  { name: "Art card 300 GSM 20X30", category: "Board", stockUnit: "sheet", purchaseUnit: "packet", factor: "100", reorder: "300", qty: "800", rate: "7.50", paper: ["Art paper", 300, "20X30"] },
  { name: "Maplitho 70 GSM 18X23", category: "Paper", stockUnit: "sheet", purchaseUnit: "ream", factor: "500", reorder: "1000", qty: "5000", rate: "1.10", paper: ["Maplitho", 70, "18X23"] },
  { name: "Process ink — cyan", category: "Ink", stockUnit: "kg", reorder: "2", qty: "5", rate: "950" },
  { name: "Process ink — black", category: "Ink", stockUnit: "kg", reorder: "2", qty: "1.5", rate: "820" },
  { name: "CTP plates 18X23", category: "Plates", stockUnit: "piece", purchaseUnit: "box", factor: "50", reorder: "40", qty: "120", rate: "180" },
  { name: "Matt lamination film 13 inch", category: "Lamination film", stockUnit: "roll", reorder: "2", qty: "4", rate: "2600" },
  { name: "Gold foil roll", category: "Foil", stockUnit: "roll", reorder: "1", qty: "0", rate: "1450" },
  { name: "Box pasting glue", category: "Glue", stockUnit: "kg", reorder: "5", qty: "12", rate: "140" },
];
const NOTE = "Sample item — remove it from Inventory when you add your own stock.";

export async function loadSampleItems(actor: InvActor) {
  need(actor, "inventory.items");
  need(actor, "inventory.stock_in");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    // Under the unit's row lock: two clicks cannot both see an empty inventory.
    await tx.$queryRaw`SELECT id FROM Organization WHERE id = ${org} FOR UPDATE`;
    if (await tx.inventoryItem.count({ where: { organizationId: org, isSample: true } })) throw new InventoryError("Sample items were already loaded once for this unit.");
    if (await tx.inventoryItem.count({ where: { organizationId: org, archivedAt: null } })) throw new InventoryError("Samples can only be added to an empty inventory.");
    const cats = new Map((await tx.inventoryCategory.findMany({ where: { organizationId: org } })).map((c) => [c.name.toLowerCase(), c.id]));
    const locationId = await defaultLocationId(tx, org);
    let n = 0;
    for (const s of SAMPLES) {
      n++;
      let categoryId = cats.get(s.category.toLowerCase());
      if (!categoryId) {
        categoryId = (await tx.inventoryCategory.create({ data: { organizationId: org, name: s.category, sortOrder: 100 } })).id;
        cats.set(s.category.toLowerCase(), categoryId);
      }
      const item = await tx.inventoryItem.create({
        data: {
          organizationId: org, categoryId, name: `${s.name} (sample)`, code: `SAMPLE-${n}`, stockUnit: s.stockUnit, purchaseUnit: s.purchaseUnit ?? null,
          purchaseFactor: D(s.factor ?? "1"), reorderLevel: D(s.reorder), notes: NOTE, isSample: true,
          paperQuality: s.paper?.[0] ?? null, paperGsm: s.paper?.[1] ?? null, sheetSize: s.paper?.[2] ?? null,
        },
      });
      if (Number(s.qty) > 0) {
        await lockItem(tx, org, item.id);
        await post(tx, actor, [{ itemId: item.id, locationId, type: "OPENING", qty: D(s.qty), unitCost: D(s.rate), note: "Sample opening stock" }]);
      }
    }
    return { created: SAMPLES.length };
  });
}

export async function hasSampleItems(organizationId: string) {
  return (await prisma.inventoryItem.count({ where: { organizationId, isSample: true, archivedAt: null } })) > 0;
}

/** Reverses and archives never-used samples; returns how many were removed and how many were kept (used). */
export async function removeSampleItems(actor: InvActor) {
  need(actor, "inventory.items");
  need(actor, "inventory.adjust");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    const samples = await tx.inventoryItem.findMany({ where: { organizationId: org, isSample: true, archivedAt: null }, orderBy: { id: "asc" } });
    let removed = 0;
    let kept = 0;
    for (const it of samples) {
      await lockItem(tx, org, it.id);
      const moves = await tx.stockMovement.findMany({ where: { organizationId: org, itemId: it.id } });
      const used =
        moves.some((m) => m.type !== "OPENING") ||
        (await tx.purchaseLine.count({ where: { organizationId: org, itemId: it.id } })) > 0 ||
        (await tx.jobMaterial.count({ where: { organizationId: org, itemId: it.id } })) > 0 ||
        (await tx.stockCountLine.count({ where: { organizationId: org, itemId: it.id, count: { status: "DRAFT" } } })) > 0; // in an open count
      if (used) {
        kept++;
        continue;
      }
      for (const m of moves) {
        await post(tx, actor, [{ itemId: it.id, locationId: m.locationId, type: "REVERSAL", qty: D(m.qty).negated(), unitCost: m.unitCost === null ? null : D(m.unitCost), reversesId: m.id, note: "Sample removed" }]);
      }
      await tx.inventoryItem.update({ where: { id: it.id }, data: { archivedAt: new Date(), avgCost: D(0) } });
      removed++;
    }
    return { removed, kept };
  });
}
