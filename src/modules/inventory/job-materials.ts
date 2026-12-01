import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/permissions";
import type { QuotationDoc } from "@/modules/quotations/service";
import { D, InventoryError, defaultLocationId, inventoryEnabled, lockItem, need, post, write, type InvActor, type Tx } from "./service";

/**
 * Job materials (docs/architecture/16-inventory.md, phase 4).
 *
 * - When a job is created from a finalised quotation, the paper each quotation part needs (sheets on its
 *   parent sheet, from the priced "Paper" line) plus the unit's wastage % is issued to the job straight
 *   away (owner: issue at job creation; negative stock allowed). Runs once per job: the job row is
 *   locked and nothing happens if AUTO rows already exist. It is a system step of creating the job, so
 *   it does not need the creator's inventory.issue permission; manual issue / return do.
 * - A paper with no matching inventory item (same quality, GSM, sheet size; counted in sheets) is kept
 *   as an unmatched row so the job page can show it and let someone pick an item.
 * - Job cost = Σ issued × cost at issue time − returns (movements of the job, incl. bills bought for it).
 */

export type PaperNeed = { quality: string; gsm: number; sheetSize: string; sheets: number };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const SHEET_UNITS = new Set(["sheet", "sheets"]);
const LABEL = /^Paper \((.+), (\d+(?:\.\d+)?) GSM, (\d+) × (.+)\)$/;

/** Paper needed by a quotation, merged per quality + GSM + sheet size. Older quotations: parsed from the line label. */
export function paperNeeds(doc: QuotationDoc | null | undefined): PaperNeed[] {
  const out = new Map<string, PaperNeed>();
  for (const item of doc?.items ?? []) {
    for (const part of item.parts ?? []) {
      const line = part.result?.lines?.find((l) => l.key === "paper");
      if (!line) continue;
      const d = line.detail as Partial<PaperNeed> | undefined;
      let need: PaperNeed | null = null;
      if (d && d.quality && d.gsm && d.sheetSize && d.sheets) need = { quality: String(d.quality), gsm: Number(d.gsm), sheetSize: String(d.sheetSize), sheets: Number(d.sheets) };
      else {
        const m = LABEL.exec(line.label);
        if (m) need = { quality: m[1], gsm: Number(m[2]), sheetSize: m[4], sheets: Number(m[3]) };
      }
      if (!need || !(need.sheets > 0)) continue;
      const key = `${norm(need.quality)}|${need.gsm}|${norm(need.sheetSize)}`;
      const prev = out.get(key);
      out.set(key, prev ? { ...prev, sheets: prev.sheets + need.sheets } : need);
    }
  }
  return [...out.values()];
}

/** Sheets to issue: needed + wastage %, rounded up to a whole sheet. */
export const withWastage = (sheets: number, pct: number) => Math.ceil(sheets * (1 + pct / 100) - 1e-9);

async function lockJob(tx: Tx, organizationId: string, jobId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM Job WHERE id = ${jobId} AND organizationId = ${organizationId} AND deletedAt IS NULL FOR UPDATE`;
  if (rows.length !== 1) throw new InventoryError("Job not found");
}

/**
 * Issues the paper a new job's quotation needs. Returns what happened, or `skipped` when the unit has no
 * inventory, the job has no quotation, or it was already done.
 */
export async function autoIssueForJob(actor: InvActor, jobId: string) {
  if (!(await inventoryEnabled(actor.organizationId))) return { skipped: "plan" as const };
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await lockJob(tx, org, jobId);
    if (await tx.jobMaterial.count({ where: { organizationId: org, jobId, source: "AUTO" } })) return { skipped: "done" as const };
    const job = await tx.job.findFirstOrThrow({ where: { organizationId: org, id: jobId }, select: { quotationId: true } });
    if (!job.quotationId) return { skipped: "no-quotation" as const };
    const q = await tx.quotation.findFirst({ where: { organizationId: org, id: job.quotationId }, select: { itemsJson: true } });
    const needs = paperNeeds(q?.itemsJson as unknown as QuotationDoc);
    if (!needs.length) return { skipped: "no-paper" as const };
    const o = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryWastagePct: true } });
    const pct = Number(o.inventoryWastagePct);
    const items = await tx.inventoryItem.findMany({ where: { organizationId: org, archivedAt: null, isSample: false, paperQuality: { not: null }, paperGsm: { not: null }, sheetSize: { not: null } } });
    const locationId = await defaultLocationId(tx, org);
    const plan = needs.map((n) => {
      const match = items.find((i) => SHEET_UNITS.has(i.stockUnit.trim().toLowerCase()) && norm(i.paperQuality!) === norm(n.quality) && i.paperGsm === n.gsm && norm(i.sheetSize!) === norm(n.sheetSize));
      return { need: n, qty: withWastage(n.sheets, pct), item: match ?? null };
    });
    for (const itemId of [...new Set(plan.filter((p) => p.item).map((p) => p.item!.id))].sort()) await lockItem(tx, org, itemId);
    let issued = 0;
    for (const p of plan) {
      await tx.jobMaterial.create({
        data: {
          organizationId: org, jobId, itemId: p.item?.id ?? null, source: "AUTO", unit: "sheet", requiredQty: p.qty, createdById: actor.userId,
          description: `${p.need.quality} ${p.need.gsm} GSM ${p.need.sheetSize} — ${p.need.sheets} sheets + ${pct}% wastage`,
          paperQuality: p.need.quality, paperGsm: p.need.gsm, sheetSize: p.need.sheetSize,
        },
      });
      if (p.item) {
        await post(tx, actor, [{ itemId: p.item.id, locationId, type: "JOB_ISSUE", qty: D(p.qty).negated(), jobId, note: "From the job's quotation" }]);
        issued++;
      }
    }
    return { issued, unmatched: plan.length - issued };
  });
}

const qtySchema = z.union([z.string(), z.number()]).transform((v) => String(v ?? "").trim())
  .refine((v) => /^\d{1,9}(\.\d{1,3})?$/.test(v), "Quantity: enter a number").transform((v) => D(v)).refine((v) => v.gt(0), "Quantity must be more than 0");

const issueSchema = z.object({ itemId: z.string().min(1, "Choose an item"), qty: qtySchema, materialId: z.string().optional().transform((v) => v || null), note: z.string().trim().max(300).optional() });

/** Issue stock to a job by hand; with materialId, also links an unmatched requirement to this item. */
export async function issueToJob(actor: InvActor, jobId: string, input: unknown) {
  need(actor, "inventory.issue");
  const p = issueSchema.safeParse(input);
  if (!p.success) throw new InventoryError(p.error.issues[0]?.message ?? "Invalid input");
  const { itemId, qty, materialId, note } = p.data;
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await lockJob(tx, org, jobId);
    await lockItem(tx, org, itemId);
    const item = await tx.inventoryItem.findFirstOrThrow({ where: { organizationId: org, id: itemId } });
    if (item.archivedAt) throw new InventoryError("This item is archived. Restore it first.");
    if (materialId) {
      const need = await tx.jobMaterial.findFirst({ where: { organizationId: org, id: materialId, jobId }, select: { unit: true } });
      if (!need) throw new InventoryError("Requirement not found");
      if (need.unit.trim().toLowerCase().replace(/s$/, "") !== item.stockUnit.trim().toLowerCase().replace(/s$/, "")) {
        throw new InventoryError(`This need is in ${need.unit}s but ${item.name} is counted in ${item.stockUnit}. Pick an item counted in ${need.unit}s.`);
      }
      const { count } = await tx.jobMaterial.updateMany({ where: { organizationId: org, id: materialId, jobId, itemId: null }, data: { itemId } });
      if (count !== 1) throw new InventoryError("That requirement is already linked to an item.");
    } else {
      await tx.jobMaterial.create({ data: { organizationId: org, jobId, itemId, source: "MANUAL", unit: item.stockUnit, requiredQty: qty, description: item.name, createdById: actor.userId } });
    }
    await post(tx, actor, [{ itemId, locationId: await defaultLocationId(tx, org), type: "JOB_ISSUE", qty: qty.toDecimalPlaces(3).negated(), jobId, note: note || null }]);
  });
}

const returnSchema = z.object({ itemId: z.string().min(1), qty: qtySchema, note: z.string().trim().max(300).optional() });

/** Unused stock back from a job; never more than the job's net issue of that item. */
export async function returnFromJob(actor: InvActor, jobId: string, input: unknown) {
  need(actor, "inventory.issue");
  const p = returnSchema.safeParse(input);
  if (!p.success) throw new InventoryError(p.error.issues[0]?.message ?? "Invalid input");
  const { itemId, qty, note } = p.data;
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await lockJob(tx, org, jobId);
    await lockItem(tx, org, itemId);
    const net = D((await tx.stockMovement.aggregate({ where: { organizationId: org, jobId, itemId }, _sum: { qty: true } }))._sum.qty ?? 0).negated();
    if (qty.gt(net)) throw new InventoryError(`Only ${net.toString()} was issued to this job (after returns).`);
    // Returned at the job's NET cost per unit (all issues, returns and reversals), so the job's cost
    // goes down by exactly what it is being charged for these units.
    const all = await tx.stockMovement.findMany({ where: { organizationId: org, jobId, itemId }, select: { qty: true, unitCost: true } });
    const netCost = all.reduce((a, m) => a.minus(D(m.qty).times(m.unitCost ?? 0)), D(0));
    const unitCost = net.gt(0) ? Prisma.Decimal.max(netCost, 0).dividedBy(net).toDecimalPlaces(4) : null;
    await post(tx, actor, [{ itemId, locationId: await defaultLocationId(tx, org), type: "JOB_RETURN", qty: qty.toDecimalPlaces(3), unitCost, jobId, note: note || null }]);
  });
}

/** Retry for a job whose automatic issue did not run (e.g. created before items existed). */
export async function rerunAutoIssue(actor: InvActor, jobId: string) {
  need(actor, "inventory.issue");
  return autoIssueForJob(actor, jobId);
}

/** Job page: requirements, net issued per item, movements and cost (cost only with inventory.costs). */
export async function jobMaterials(actor: InvActor, jobId: string) {
  if (!can(actor, "inventory.view")) return null;
  const org = actor.organizationId;
  const [materials, moves, enabled] = await Promise.all([
    prisma.jobMaterial.findMany({ where: { organizationId: org, jobId }, orderBy: { createdAt: "asc" }, include: { item: { select: { name: true, stockUnit: true } } } }),
    prisma.stockMovement.findMany({ where: { organizationId: org, jobId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { item: { select: { name: true, stockUnit: true } } } }),
    inventoryEnabled(org),
  ]);
  const byItem = new Map<string, { itemId: string; name: string; unit: string; issued: Prisma.Decimal; cost: Prisma.Decimal }>();
  for (const m of moves) {
    const row = byItem.get(m.itemId) ?? { itemId: m.itemId, name: m.item.name, unit: m.item.stockUnit, issued: D(0), cost: D(0) };
    row.issued = row.issued.minus(m.qty);
    row.cost = row.cost.minus(D(m.qty).times(m.unitCost ?? 0));
    byItem.set(m.itemId, row);
  }
  const showCost = can(actor, "inventory.costs");
  const items = [...byItem.values()].map((r) => ({ ...r, cost: showCost ? r.cost.toDecimalPlaces(2) : null }));
  return {
    enabled,
    materials: materials.map((m) => ({ id: m.id, description: m.description, itemId: m.itemId, itemName: m.item?.name ?? null, requiredQty: D(m.requiredQty), unit: m.unit, source: m.source })),
    items,
    totalCost: showCost ? items.reduce((a, r) => a.plus(r.cost ?? 0), D(0)) : null,
    hasAuto: materials.some((m) => m.source === "AUTO"),
  };
}
