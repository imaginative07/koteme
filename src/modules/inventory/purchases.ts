import { Prisma, type PurchaseStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/permissions";
import {
  D, InventoryError, defaultLocationId, lockItem, need, post, replayAverage, write, type InvActor, type Tx,
} from "./service";

/**
 * Suppliers, purchase bills and supplier payments (docs/architecture/16-inventory.md, phase 3).
 *
 * - DRAFT bills are freely edited. POSTING (once — conditional status update) adds the stock as one
 *   PURCHASE movement per line, costed at the rate per stock unit BEFORE GST (GST is the unit's input
 *   tax, not stock cost). A bill marked "for job" also issues the same quantity to that job (JOB_ISSUE).
 * - CANCELLING a posted bill reverses every movement of its lines and rebuilds the average cost of
 *   those items. Refused while payments are recorded (remove them first, so the books stay explainable).
 * - Payments only for POSTED bills and never more than the balance (checked under the bill's row lock).
 * - Items are locked in id order so two bills touching the same items cannot deadlock.
 */

const money = (n: Prisma.Decimal) => n.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const num = (label: string, re: RegExp) =>
  z.union([z.string(), z.number()]).transform((v) => String(v ?? "").trim()).refine((v) => re.test(v), `${label}: enter a valid number`).transform((v) => D(v));
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date").refine((v) => !Number.isNaN(Date.parse(v)), "Enter a valid date");

function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new InventoryError(r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}

function needView(actor: InvActor) {
  if (!can(actor, "purchases.view") && !can(actor, "purchases.edit")) need(actor, "purchases.view");
}

// ---------------------------------------------------------------- suppliers

export const supplierSchema = z.object({
  name: z.string().trim().min(2, "Enter the supplier name").max(120),
  contactPerson: optionalText(120),
  phone: z.string().trim().max(20).optional().transform((v) => v || null).refine((v) => v === null || /^[+\d][\d\s-]{5,18}$/.test(v), "Enter a valid phone number"),
  email: z.string().trim().max(191).optional().transform((v) => v || null).refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid email"),
  gstin: z.string().trim().toUpperCase().max(20).optional().transform((v) => v || null).refine((v) => v === null || /^[0-9A-Z]{15}$/.test(v), "GSTIN has 15 letters and digits"),
  address: optionalText(1000),
  notes: optionalText(2000),
});

export async function saveSupplier(actor: InvActor, id: string | null, input: unknown) {
  need(actor, "suppliers.edit");
  const data = parse(supplierSchema, input);
  try {
    return await write(actor, async (tx) => {
      if (!id) return tx.supplier.create({ data: { ...data, organizationId: actor.organizationId } });
      const { count } = await tx.supplier.updateMany({ where: { organizationId: actor.organizationId, id }, data });
      if (count !== 1) throw new InventoryError("Supplier not found");
      return tx.supplier.findFirstOrThrow({ where: { organizationId: actor.organizationId, id } });
    });
  } catch (e) {
    if (isUnique(e)) throw new InventoryError("A supplier with this name already exists.");
    throw e;
  }
}

export async function setSupplierArchived(actor: InvActor, id: string, archived: boolean) {
  need(actor, "suppliers.edit");
  await write(actor, async (tx) => {
    const { count } = await tx.supplier.updateMany({ where: { organizationId: actor.organizationId, id }, data: { archivedAt: archived ? new Date() : null } });
    if (count !== 1) throw new InventoryError("Supplier not found");
  });
}

/** Suppliers with the amount still owed on their posted bills. */
export async function listSuppliers(actor: InvActor, opts: { archived?: boolean } = {}) {
  needView(actor);
  const org = actor.organizationId;
  const suppliers = await prisma.supplier.findMany({ where: { organizationId: org, archivedAt: opts.archived ? { not: null } : null }, orderBy: { name: "asc" } });
  const sums = await prisma.purchase.groupBy({ by: ["supplierId"], where: { organizationId: org, status: "POSTED", supplierId: { in: suppliers.map((s) => s.id) } }, _sum: { total: true, paid: true }, _count: true });
  const by = new Map(sums.map((x) => [x.supplierId, x]));
  return suppliers.map((s) => {
    const x = by.get(s.id);
    return { ...s, bills: x?._count ?? 0, total: D(x?._sum.total ?? 0), due: D(x?._sum.total ?? 0).minus(x?._sum.paid ?? 0) };
  });
}

export async function getSupplier(actor: InvActor, id: string) {
  needView(actor);
  return prisma.supplier.findFirst({ where: { organizationId: actor.organizationId, id } });
}

// ---------------------------------------------------------------- bills

const lineSchema = z.object({
  itemId: z.string().min(1, "Choose an item"),
  qty: num("Quantity", /^\d{1,9}(\.\d{1,3})?$/).refine((v) => v.gt(0), "Quantity must be more than 0"),
  unit: z.enum(["stock", "purchase"]).default("stock"),
  rate: num("Rate", /^\d{1,9}(\.\d{1,4})?$/),
  gstPercent: num("GST %", /^\d{1,2}(\.\d{1,2})?$/).refine((v) => v.lte(28), "GST % must be 0–28").default(D(0)),
});

export const purchaseSchema = z
  .object({
    supplierId: z.string().optional().transform((v) => v || null),
    supplierName: optionalText(120),
    billNo: optionalText(40),
    billDate: isoDate,
    locationId: z.string().optional().transform((v) => v || null),
    jobId: z.string().optional().transform((v) => v || null),
    notes: optionalText(2000),
    lines: z.array(lineSchema).min(1, "Add at least one item").max(100, "At most 100 lines per bill"),
  })
  .refine((p) => p.supplierId || p.supplierName, { message: "Choose a supplier or type the seller's name", path: ["supplierName"] });

type PurchaseInput = z.infer<typeof purchaseSchema>;

/** Validates references and works out line amounts (server-side; client totals are never trusted). */
async function resolve(tx: Tx, actor: InvActor, p: PurchaseInput) {
  const org = actor.organizationId;
  let supplierName = p.supplierName;
  if (p.supplierId) {
    const s = await tx.supplier.findFirst({ where: { organizationId: org, id: p.supplierId, archivedAt: null } });
    if (!s) throw new InventoryError("Supplier not found");
    supplierName = s.name;
  }
  if (p.jobId) {
    const j = await tx.job.findFirst({ where: { organizationId: org, id: p.jobId, deletedAt: null }, select: { workStatus: true } });
    if (!j) throw new InventoryError("Job not found");
    if (j.workStatus !== "PENDING" && j.workStatus !== "ONGOING") throw new InventoryError("That job is already completed or delivered. Choose an open job or none.");
  }
  const o = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } });
  let locationId = o.inventoryMultiLocation && p.locationId ? p.locationId : await defaultLocationId(tx, org);
  const loc = await tx.inventoryLocation.findFirst({ where: { organizationId: org, id: locationId, archivedAt: null }, select: { id: true } });
  if (!loc) throw new InventoryError("Store not found");
  locationId = loc.id;

  const items = await tx.inventoryItem.findMany({ where: { organizationId: org, id: { in: p.lines.map((l) => l.itemId) } } });
  const byId = new Map(items.map((i) => [i.id, i]));
  let subtotal = D(0);
  let tax = D(0);
  const lines = p.lines.map((l, i) => {
    const item = byId.get(l.itemId);
    if (!item) throw new InventoryError(`Line ${i + 1}: item not found`);
    if (item.archivedAt) throw new InventoryError(`Line ${i + 1}: ${item.name} is archived`);
    if (l.unit === "purchase" && !item.purchaseUnit) throw new InventoryError(`Line ${i + 1}: ${item.name} has no pack unit`);
    const factor = l.unit === "purchase" ? D(item.purchaseFactor) : D(1);
    const stockQty = l.qty.times(factor).toDecimalPlaces(3);
    if (stockQty.isZero() || stockQty.gt(1_000_000_000)) throw new InventoryError(`Line ${i + 1}: quantity out of range`);
    const amount = money(l.qty.times(l.rate));
    const taxAmount = money(amount.times(l.gstPercent).dividedBy(100));
    if (amount.gt("9999999999")) throw new InventoryError(`Line ${i + 1}: amount too large`);
    subtotal = subtotal.plus(amount);
    tax = tax.plus(taxAmount);
    return { itemId: l.itemId, qty: l.qty.toDecimalPlaces(3), unit: l.unit, stockQty, rate: l.rate.toDecimalPlaces(4), gstPercent: l.gstPercent, amount, taxAmount, sortOrder: i, factor };
  });
  const total = subtotal.plus(tax);
  if (total.gt("9999999999")) throw new InventoryError("Bill total too large");
  return { supplierName: supplierName!, locationId, lines, subtotal, tax, total };
}

/** Creates or edits a DRAFT bill (lines replaced as a whole). */
export async function savePurchase(actor: InvActor, id: string | null, input: unknown, opts: { post?: boolean } = {}) {
  need(actor, "purchases.edit");
  const p = parse(purchaseSchema, input);
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    if (id) await tx.$queryRaw`SELECT id FROM Purchase WHERE id = ${id} AND organizationId = ${org} FOR UPDATE`;
    const r = await resolve(tx, actor, p);
    const head = {
      supplierId: p.supplierId, supplierName: r.supplierName, billNo: p.billNo, billDate: new Date(`${p.billDate}T00:00:00Z`),
      locationId: r.locationId, jobId: p.jobId, notes: p.notes, subtotal: r.subtotal, tax: r.tax, total: r.total,
    };
    let purchaseId: string;
    if (!id) {
      purchaseId = (await tx.purchase.create({ data: { ...head, organizationId: org, createdById: actor.userId } })).id;
    } else {
      const { count } = await tx.purchase.updateMany({ where: { organizationId: org, id, status: "DRAFT" }, data: head });
      if (count !== 1) throw new InventoryError("Only a draft bill can be changed.");
      await tx.purchaseLine.deleteMany({ where: { organizationId: org, purchaseId: id } });
      purchaseId = id;
    }
    await tx.purchaseLine.createMany({ data: r.lines.map(({ factor: _f, ...l }) => ({ ...l, organizationId: org, purchaseId })) });
    // Save & post is one transaction: a failed post leaves no stray draft behind.
    if (opts.post) await postInTx(tx, actor, purchaseId);
    return { id: purchaseId };
  });
}

/** Adds the bill's stock (and issues it to the job when the bill is for a job). */
export async function postPurchase(actor: InvActor, id: string) {
  need(actor, "purchases.edit");
  return write(actor, (tx) => postInTx(tx, actor, id));
}

async function postInTx(tx: Tx, actor: InvActor, id: string) {
  {
    const org = actor.organizationId;
    // Row lock first: an edit of the same draft cannot replace its lines while it is being posted.
    await tx.$queryRaw`SELECT id FROM Purchase WHERE id = ${id} AND organizationId = ${org} FOR UPDATE`;
    const bill = await tx.purchase.findFirst({ where: { organizationId: org, id }, include: { lines: { orderBy: { sortOrder: "asc" } } } });
    if (!bill) throw new InventoryError("Bill not found");
    if (bill.status !== "DRAFT") throw new InventoryError("This bill is already posted or cancelled.");
    // Re-check everything at posting time (items or job may have changed since the draft was saved).
    const r = await resolve(tx, actor, {
      supplierId: bill.supplierId, supplierName: bill.supplierName, billNo: bill.billNo, billDate: bill.billDate.toISOString().slice(0, 10),
      locationId: bill.locationId, jobId: bill.jobId, notes: bill.notes,
      lines: bill.lines.map((l) => ({ itemId: l.itemId, qty: D(l.qty), unit: l.unit as "stock" | "purchase", rate: D(l.rate), gstPercent: D(l.gstPercent) })),
    });
    const { count } = await tx.purchase.updateMany({ where: { organizationId: org, id, status: "DRAFT" }, data: { status: "POSTED", postedAt: new Date(), locationId: r.locationId } });
    if (count !== 1) throw new InventoryError("This bill is already posted or cancelled.");
    for (const itemId of [...new Set(bill.lines.map((l) => l.itemId))].sort()) await lockItem(tx, org, itemId);
    // Items the job already received automatically from its quotation: the bill refills stock instead of
    // issuing the same paper to the job a second time.
    const autoIssued = new Set(
      bill.jobId ? (await tx.jobMaterial.findMany({ where: { organizationId: org, jobId: bill.jobId, source: "AUTO", itemId: { not: null } }, select: { itemId: true } })).map((m) => m.itemId) : [],
    );
    for (const [i, line] of bill.lines.entries()) {
      const calc = r.lines[i];
      const unitCost = calc.rate.dividedBy(calc.factor);
      // Pack size may have changed since the draft: the bill shows what was actually added.
      if (!calc.stockQty.equals(line.stockQty)) await tx.purchaseLine.update({ where: { id: line.id }, data: { stockQty: calc.stockQty } });
      await post(tx, actor, [{ itemId: line.itemId, locationId: r.locationId, type: "PURCHASE", qty: calc.stockQty, unitCost, purchaseLineId: line.id, note: bill.billNo ? `Bill ${bill.billNo}` : null }]);
      if (bill.jobId && !autoIssued.has(line.itemId)) {
        await post(tx, actor, [{ itemId: line.itemId, locationId: r.locationId, type: "JOB_ISSUE", qty: calc.stockQty.negated(), unitCost, jobId: bill.jobId, purchaseLineId: line.id, note: "Bought for this job" }]);
      }
    }
  }
}

/** Draft → cancelled. Posted → its stock movements are reversed (refused while payments exist). */
export async function cancelPurchase(actor: InvActor, id: string) {
  need(actor, "purchases.edit");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await tx.$queryRaw`SELECT id FROM Purchase WHERE id = ${id} AND organizationId = ${org} FOR UPDATE`;
    const bill = await tx.purchase.findFirst({ where: { organizationId: org, id }, include: { lines: true } });
    if (!bill) throw new InventoryError("Bill not found");
    if (bill.status === "CANCELLED") throw new InventoryError("This bill is already cancelled.");
    if (bill.status === "POSTED") {
      if (D(bill.paid).gt(0)) throw new InventoryError("Payments are recorded on this bill. Remove them first.");
      const itemIds = [...new Set(bill.lines.map((l) => l.itemId))].sort();
      for (const itemId of itemIds) await lockItem(tx, org, itemId);
      if (bill.jobId) {
        // Refuse when part of what this bill issued to the job was already returned (else stock appears from nowhere).
        for (const itemId of itemIds) {
          const billIssued = D((await tx.stockMovement.aggregate({ where: { organizationId: org, jobId: bill.jobId, itemId, type: "JOB_ISSUE", purchaseLineId: { in: bill.lines.map((l) => l.id) } }, _sum: { qty: true } }))._sum.qty ?? 0).negated();
          const jobNet = D((await tx.stockMovement.aggregate({ where: { organizationId: org, jobId: bill.jobId, itemId }, _sum: { qty: true } }))._sum.qty ?? 0).negated();
          if (billIssued.gt(0) && jobNet.lt(billIssued)) throw new InventoryError("Some of this bill's stock was returned from the job. Issue it back to the job before cancelling the bill.");
        }
      }
      const moves = await tx.stockMovement.findMany({ where: { organizationId: org, purchaseLineId: { in: bill.lines.map((l) => l.id) }, type: { not: "REVERSAL" } } });
      const done = new Set((await tx.stockMovement.findMany({ where: { organizationId: org, reversesId: { in: moves.map((m) => m.id) } }, select: { reversesId: true } })).map((m) => m.reversesId));
      const o = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } });
      for (const m of moves) {
        if (done.has(m.id)) continue;
        if (!o.inventoryMultiLocation) {
          const isDefault = await tx.inventoryLocation.count({ where: { organizationId: org, id: m.locationId, isDefault: true } });
          if (!isDefault) throw new InventoryError("This bill's stock is in another store. Turn on multiple stores to cancel it.");
        }
        await post(tx, actor, [{
          itemId: m.itemId, locationId: m.locationId, type: "REVERSAL", qty: D(m.qty).negated(), unitCost: m.unitCost === null ? null : D(m.unitCost),
          reversesId: m.id, jobId: m.jobId, purchaseLineId: m.purchaseLineId, note: "Bill cancelled",
        }]);
      }
      for (const itemId of itemIds) await replayAverage(tx, org, itemId);
    }
    const { count } = await tx.purchase.updateMany({ where: { organizationId: org, id, status: bill.status }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    if (count !== 1) throw new InventoryError("This bill changed meanwhile. Reload and try again.");
  });
}

export const paymentSchema = z.object({
  amount: num("Amount", /^\d{1,10}(\.\d{1,2})?$/).refine((v) => v.gt(0), "Amount must be more than 0"),
  paidOn: isoDate,
  mode: optionalText(30),
  note: optionalText(300),
});

export async function addPayment(actor: InvActor, purchaseId: string, input: unknown) {
  need(actor, "purchases.edit");
  const p = parse(paymentSchema, input);
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    await tx.$queryRaw`SELECT id FROM Purchase WHERE id = ${purchaseId} AND organizationId = ${org} FOR UPDATE`;
    const bill = await tx.purchase.findFirst({ where: { organizationId: org, id: purchaseId } });
    if (!bill) throw new InventoryError("Bill not found");
    if (bill.status !== "POSTED") throw new InventoryError("Payments can be recorded only on a posted bill.");
    if (D(bill.paid).plus(p.amount).gt(bill.total)) throw new InventoryError(`Only ${D(bill.total).minus(bill.paid).toFixed(2)} is due on this bill.`);
    await tx.purchasePayment.create({ data: { organizationId: org, purchaseId, amount: p.amount, paidOn: new Date(`${p.paidOn}T00:00:00Z`), mode: p.mode, note: p.note, createdById: actor.userId } });
    await tx.purchase.update({ where: { id: purchaseId }, data: { paid: D(bill.paid).plus(p.amount) } });
  });
}

export async function deletePayment(actor: InvActor, paymentId: string) {
  need(actor, "purchases.edit");
  return write(actor, async (tx) => {
    const org = actor.organizationId;
    const pay = await tx.purchasePayment.findFirst({ where: { organizationId: org, id: paymentId } });
    if (!pay) throw new InventoryError("Payment not found");
    await tx.$queryRaw`SELECT id FROM Purchase WHERE id = ${pay.purchaseId} AND organizationId = ${org} FOR UPDATE`;
    const bill = await tx.purchase.findFirstOrThrow({ where: { organizationId: org, id: pay.purchaseId } });
    await tx.purchasePayment.delete({ where: { id: pay.id } });
    await tx.purchase.update({ where: { id: bill.id }, data: { paid: Prisma.Decimal.max(D(bill.paid).minus(pay.amount), 0) } });
    return { purchaseId: bill.id };
  });
}

// ---------------------------------------------------------------- reads

export async function listPurchases(actor: InvActor, opts: { status?: PurchaseStatus; supplierId?: string; due?: boolean } = {}) {
  needView(actor);
  const rows = await prisma.purchase.findMany({
    where: {
      organizationId: actor.organizationId,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.supplierId ? { supplierId: opts.supplierId } : {}),
      ...(opts.due ? { status: "POSTED" } : {}),
    },
    orderBy: [{ billDate: "desc" }, { createdAt: "desc" }],
    take: 500,
    include: { job: { select: { id: true, title: true } }, _count: { select: { lines: true } } },
  });
  return rows
    .map((p) => ({ ...p, due: D(p.total).minus(p.paid) }))
    .filter((p) => !opts.due || p.due.gt(0));
}

export async function getPurchase(actor: InvActor, id: string) {
  needView(actor);
  const org = actor.organizationId;
  const bill = await prisma.purchase.findFirst({
    where: { organizationId: org, id },
    include: {
      lines: { orderBy: { sortOrder: "asc" }, include: { item: { select: { id: true, name: true, stockUnit: true, purchaseUnit: true } } } },
      payments: { orderBy: { paidOn: "asc" } },
      location: { select: { name: true } },
      job: { select: { id: true, title: true } },
    },
  });
  if (!bill) return null;
  return { ...bill, due: D(bill.total).minus(bill.paid) };
}

/** Choices for the bill form: active items (with pack info), suppliers, stores, open jobs. */
export async function purchaseFormOptions(actor: InvActor) {
  need(actor, "purchases.edit");
  const org = actor.organizationId;
  const [items, suppliers, locations, jobs, o] = await Promise.all([
    prisma.inventoryItem.findMany({ where: { organizationId: org, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, stockUnit: true, purchaseUnit: true, purchaseFactor: true } }),
    prisma.supplier.findMany({ where: { organizationId: org, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.inventoryLocation.findMany({ where: { organizationId: org, archivedAt: null }, orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true } }),
    prisma.job.findMany({ where: { organizationId: org, deletedAt: null, workStatus: { in: ["PENDING", "ONGOING"] } }, orderBy: { createdAt: "desc" }, take: 200, select: { id: true, title: true, customer: { select: { companyName: true } } } }),
    prisma.organization.findUniqueOrThrow({ where: { id: org }, select: { inventoryMultiLocation: true } }),
  ]);
  return {
    items: items.map((i) => ({ ...i, purchaseFactor: Number(i.purchaseFactor) })),
    suppliers, locations: o.inventoryMultiLocation ? locations : [], jobs: jobs.map((j) => ({ id: j.id, label: `${j.title} — ${j.customer.companyName}` })),
  };
}
