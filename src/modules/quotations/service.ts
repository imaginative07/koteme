import { CUSTOMER_TEXT_MAX } from "./customer-lines";
import { roundUpRupee, totalsOf } from "./totals";
import { Prisma } from "@prisma/client";
import { can, type Permission } from "@/lib/auth/permissions";
import { z } from "zod";
import { prisma, type Tx } from "@/lib/db/prisma";
import { computeItem, type ItemQuote } from "@/modules/pricing/compute";
import { listsForOrg } from "@/modules/pricing/lists";
import { PricingError, type PriceLists } from "@/modules/pricing/types";
import { CreditError, PERIOD_DAYS, TX_OPTIONS, debit, ensureCurrentPeriod, getCreditSettings, lockOrganization, refund } from "@/modules/billing/credits";

/**
 * Quotation lifecycle (docs/architecture/14-quotations-credits.md, design-reviewed):
 * DRAFT → finalise (charge) → FINALISED → revise (rev+1, revision rule) → FINALISED → …
 * One row per quotation: a revision replaces the previous content. Nothing changes until it is finalised.
 * (Drafts with a number exist: revisions opened before 2026-12-24. They finalise by the same rule.)
 * FINALISED → cancel (owner, ≤ 24 h, refund) → CANCELLED (final; only "duplicate as new").
 * Every write locks Organization (when credits move) then the Quotation row, and checks the status +
 * revision the user saw. Prices are always recomputed on the server.
 */

export type Actor = { userId: string; organizationId: string; role: "OWNER" | "STAFF"; permissions?: unknown };

/** Per-staff permission check (src/lib/auth/permissions.ts); OWNER has every key. */
function needPerm(actor: Actor, key: Permission, message: string) {
  if (!can(actor, key)) throw new QuotationError(message);
}

export class QuotationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotationError";
  }
}

const DAY = 24 * 60 * 60 * 1000;
const CANCEL_WINDOW_MS = DAY;

/** A real spec is under 2 KB; it is stored as sent (even when it cannot be priced), so its size must be limited. */
const MAX_SPEC_CHARS = 20_000;
/** Fields of an item other than its parts. Every copy of an item goes through here, so none gets lost. */
const itemHead = (i: { title: string; customerText?: string }) => ({ title: i.title, ...(i.customerText ? { customerText: i.customerText } : {}) });

const partSchema = z.object({
  label: z.string().trim().min(1).max(40),
  spec: z.unknown().refine((s) => (JSON.stringify(s) ?? "").length <= MAX_SPEC_CHARS, "This item has too much data"),
});
const itemSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** Printed on the PDF instead of the automatic lines; blank = automatic. */
  customerText: z.string().trim().max(CUSTOMER_TEXT_MAX, `“Description for customer” can have at most ${CUSTOMER_TEXT_MAX} characters`).optional(),
  parts: z.array(partSchema).min(1).max(3),
});
const draftInputSchema = z.object({
  customerId: z.string().min(1).nullable().optional(),
  items: z.array(itemSchema).min(1, "Add at least one item").max(50),
  notes: z.string().max(2000).optional(),
  /** GST % added on the quotation (legacy: typed on the printed quotation). */
  gstPercent: z.number().min(0).max(100).optional(),
  /** Free-text rows added to the quotation (legacy "Add Row" on the printed quotation). */
  extraRows: z
    .array(z.object({ description: z.string().trim().min(1, "Describe each extra row").max(200), quantity: z.number().int().positive().max(10_000_000).optional(), amount: z.number().min(0).max(100_000_000) }))
    .max(20)
    .optional(),
});
export type DraftInput = z.infer<typeof draftInputSchema>;

/** price = the part's total rounded UP to the rupee, as the old quotation showed it (ceil of the 2-decimal value). */
export type PricedPart = {
  label: string;
  spec: unknown;
  result: ItemQuote | null;
  error: string | null;
  price?: number | null;
  /** Imported from the old app: its printed "Name: value" description, and conversion notes. Dropped once re-priced. */
  legacyDescription?: string[];
  legacyNotes?: string[];
};
export type PricedItem = { title: string; customerText?: string; parts: PricedPart[]; total: number | null };
/** legacyTotal: the old app's total for an imported quotation, kept through edits so both can be shown. */
export type ExtraRow = { description: string; quantity?: number; amount: number };
export type QuotationDoc = { version: 1; items: PricedItem[]; notes?: string; gstPercent?: number; legacyTotal?: number; extraRows?: ExtraRow[] };

/** Sum of the extra rows, in rupees to the paisa. */
export const extraRowsTotal = (rows?: ExtraRow[]) => Math.round((rows ?? []).reduce((a, r) => a + r.amount, 0) * 100) / 100;

export { roundUpRupee, totalsOf };

/** Prices every part on the server. A part that fails keeps its spec + the error (draft only). */
export function priceItems(lists: PriceLists, items: DraftInput["items"]): { doc: QuotationDoc; subtotal: number; complete: boolean } {
  let subtotal = 0;
  let complete = true;
  const priced: PricedItem[] = items.map((item) => {
    let itemTotal: number | null = 0;
    const parts = item.parts.map((p) => {
      try {
        const result = computeItem(lists, p.spec);
        const price = roundUpRupee(result.total);
        if (itemTotal !== null) itemTotal += price;
        return { label: p.label, spec: p.spec, result, error: null, price };
      } catch (e) {
        if (!(e instanceof PricingError)) throw e;
        complete = false;
        itemTotal = null;
        return { label: p.label, spec: p.spec, result: null, error: e.message, price: null };
      }
    });
    if (itemTotal !== null) subtotal += itemTotal;
    return { ...itemHead(item), parts, total: itemTotal };
  });
  return { doc: { version: 1, items: priced }, subtotal: Math.round(subtotal * 100) / 100, complete };
}

/** What the user's screen was showing; every write is refused if the row moved on since. */
export type Expected = { revision: number; version: number };

type LockedQuotation = {
  id: string;
  version: number;
  organizationId: string;
  customerId: string | null;
  number: string | null;
  status: string;
  revision: number;
  firstFinalisedAt: Date | null;
  finalisedAt: Date | null;
  freeRevisionsUsed: number;
  legacyId: number | null;
  legacyFreeRevisionUsed: boolean;
  itemsJson: unknown;
};

async function lockQuotation(tx: Tx, actor: Actor, id: string): Promise<LockedQuotation> {
  const rows = await tx.$queryRaw<LockedQuotation[]>`
    SELECT id, version, organizationId, customerId, number, status, revision, firstFinalisedAt, finalisedAt,
           freeRevisionsUsed, legacyId, legacyFreeRevisionUsed, itemsJson
    FROM Quotation WHERE id = ${id} AND organizationId = ${actor.organizationId} FOR UPDATE`;
  if (rows.length !== 1) throw new QuotationError("Quotation not found");
  const q = rows[0];
  return {
    ...q,
    revision: Number(q.revision),
    version: Number(q.version),
    freeRevisionsUsed: Number(q.freeRevisionsUsed),
    legacyFreeRevisionUsed: Boolean(q.legacyFreeRevisionUsed),
    legacyId: q.legacyId === null ? null : Number(q.legacyId),
    // MariaDB stores JSON as LONGTEXT: raw queries return it as a string.
    itemsJson: typeof q.itemsJson === "string" ? JSON.parse(q.itemsJson) : q.itemsJson,
    firstFinalisedAt: q.firstFinalisedAt ? new Date(q.firstFinalisedAt) : null,
    finalisedAt: q.finalisedAt ? new Date(q.finalisedAt) : null,
  };
}

function expectState(q: LockedQuotation, status: string, expected: Expected) {
  if (q.status !== status || q.revision !== expected.revision || q.version !== expected.version) {
    throw new QuotationError("This quotation changed in the meantime. Reload and try again.");
  }
}

/** Imported legacy quotations that carry their old number keep the legacy rules (free first edit, fixed customer). */
const isImportedFinalised = (q: Pick<LockedQuotation, "legacyId" | "number">) => q.legacyId !== null && q.number !== null;

async function assertCustomer(tx: Tx, organizationId: string, customerId: string | null | undefined) {
  if (!customerId) return;
  const c = await tx.customer.findFirst({ where: { id: customerId, organizationId, deletedAt: null }, select: { id: true } });
  if (!c) throw new QuotationError("Customer not found");
}

function parseDraft(input: unknown): DraftInput {
  const parsed = draftInputSchema.safeParse(input);
  if (!parsed.success) throw new QuotationError(parsed.error.issues[0]?.message ?? "Invalid quotation");
  return parsed.data;
}

const decimal = (n: number) => new Prisma.Decimal(n.toFixed(2));

// ---------------------------------------------------------------------------

export async function createDraft(actor: Actor, input: unknown) {
  needPerm(actor, "quotations.edit", "You do not have permission to create or edit quotations.");
  const data = parseDraft(input);
  const { doc, subtotal } = priceItems(await listsForOrg(actor.organizationId), data.items);
  if (data.notes) doc.notes = data.notes;
  if (data.gstPercent) doc.gstPercent = data.gstPercent;
  if (data.extraRows?.length) doc.extraRows = data.extraRows;
  const t = totalsOf(Math.round((subtotal + extraRowsTotal(doc.extraRows)) * 100) / 100, doc.gstPercent);
  return prisma.$transaction(async (tx) => {
    await assertCustomer(tx, actor.organizationId, data.customerId);
    return tx.quotation.create({
      data: {
        organizationId: actor.organizationId,
        customerId: data.customerId ?? null,
        status: "DRAFT",
        revision: 1,
        subtotal: decimal(t.subtotal),
        taxAmount: decimal(t.tax),
        total: decimal(t.total),
        itemsJson: doc as unknown as Prisma.InputJsonValue,
        createdById: actor.userId,
      },
    });
  }, TX_OPTIONS);
}

/** Saves a draft. After the first finalise the customer is fixed (a different customer = new quotation). */
export async function saveDraft(actor: Actor, id: string, expected: Expected, input: unknown) {
  needPerm(actor, "quotations.edit", "You do not have permission to create or edit quotations.");
  const data = parseDraft(input);
  const lists = await listsForOrg(actor.organizationId);
  const { doc, subtotal } = priceItems(lists, data.items);
  if (data.notes) doc.notes = data.notes;
  if (data.gstPercent) doc.gstPercent = data.gstPercent;
  if (data.extraRows?.length) doc.extraRows = data.extraRows;
  const t = totalsOf(Math.round((subtotal + extraRowsTotal(doc.extraRows)) * 100) / 100, doc.gstPercent);
  return prisma.$transaction(async (tx) => {
    const q = await lockQuotation(tx, actor, id);
    expectState(q, "DRAFT", expected);
    const customerId = data.customerId ?? null;
    const prevLegacyTotal = (q.itemsJson as QuotationDoc | null)?.legacyTotal;
    if (prevLegacyTotal) doc.legacyTotal = prevLegacyTotal;
    if ((q.firstFinalisedAt || isImportedFinalised(q)) && customerId !== q.customerId) {
      throw new QuotationError("A finalised quotation's customer cannot change. Use “Duplicate as new”.");
    }
    await assertCustomer(tx, actor.organizationId, customerId);
    return tx.quotation.update({
      where: { id },
      data: { customerId, subtotal: decimal(t.subtotal), taxAmount: decimal(t.tax), total: decimal(t.total), itemsJson: doc as unknown as Prisma.InputJsonValue, version: { increment: 1 } },
    });
  }, TX_OPTIONS);
}

export type FinaliseQuote = { cost: number; reason: "QUOTATION" | "QUOTATION_REVISION"; free: boolean; why: string; usesFreeRevision: boolean };

/** The credit rule for finalising this quotation now (pure; used for the preview and the charge). */
export function finaliseCost(q: Pick<LockedQuotation, "firstFinalisedAt" | "freeRevisionsUsed" | "legacyId" | "legacyFreeRevisionUsed" | "number">, s: Awaited<ReturnType<typeof getCreditSettings>>, now = new Date()): FinaliseQuote & { legacyFree: boolean } {
  if (isImportedFinalised(q) && !q.legacyFreeRevisionUsed) {
    return { cost: 0, reason: "QUOTATION_REVISION", free: true, legacyFree: true, usesFreeRevision: false, why: "First edit of an imported quotation is free" };
  }
  if (!q.firstFinalisedAt) return { cost: s.createCost, reason: "QUOTATION", free: s.createCost === 0, legacyFree: false, usesFreeRevision: false, why: "New quotation" };
  const inWindow = now.getTime() - q.firstFinalisedAt.getTime() <= s.revisionWindowDays * DAY;
  if (inWindow && q.freeRevisionsUsed < s.freeRevisions) {
    return { cost: 0, reason: "QUOTATION_REVISION", free: true, legacyFree: false, usesFreeRevision: true, why: `Free revision ${q.freeRevisionsUsed + 1} of ${s.freeRevisions}` };
  }
  return {
    cost: s.revisionCost,
    reason: "QUOTATION_REVISION",
    free: s.revisionCost === 0,
    legacyFree: false,
    usesFreeRevision: false,
    why: inWindow ? "Free revisions used up" : `More than ${s.revisionWindowDays} days after first finalising`,
  };
}

/**
 * The cost and balance shown before finalising. The balance includes the monthly rollover that
 * finalise would apply (read-only), so a unit whose period ended sees its new allowance.
 */
export async function previewFinalise(actor: Actor, id: string) {
  const q = await prisma.quotation.findFirst({ where: { id, organizationId: actor.organizationId } });
  if (!q) throw new QuotationError("Quotation not found");
  return { ...(await costAndBalance(actor, q)), expected: { revision: q.revision, version: q.version } };
}

/** The same for a quotation that is not saved yet. */
export const previewNewFinalise = (actor: Pick<Actor, "organizationId">) =>
  costAndBalance(actor, { firstFinalisedAt: null, freeRevisionsUsed: 0, legacyId: null, legacyFreeRevisionUsed: false, number: null });

async function costAndBalance(actor: Pick<Actor, "organizationId">, q: Parameters<typeof finaliseCost>[0]) {
  const [s, org] = await Promise.all([
    getCreditSettings(),
    prisma.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, include: { plan: true } }),
  ]);
  const rule = finaliseCost(q, s);
  // Same rule as ensureCurrentPeriod: no period yet, or the period has ended → the plan allowance.
  const rolled = !!org.plan && (!org.currentPeriodStart || Date.now() - org.currentPeriodStart.getTime() >= PERIOD_DAYS * DAY);
  const monthly = rolled ? org.plan!.creditsPerMonth : org.monthlyCredits;
  return { ...rule, balance: monthly + org.bonusCredits };
}

/**
 * The one place a quotation becomes FINALISED: prices `doc` with the current price lists (every part must
 * price), charges the credit rule and stores the result as `revision`. The caller holds the Organization and
 * Quotation locks and has checked the state. `confirmedCost` = the cost the user saw; refused if it is now more.
 */
async function completeFinalise(tx: Tx, actor: Actor, lockedOrg: Awaited<ReturnType<typeof lockOrganization>>, q: LockedQuotation, doc: QuotationDoc, lists: PriceLists, revision: number, confirmedCost: number) {
  if (!q.customerId) throw new QuotationError("Choose a customer before finalising.");
  await assertCustomer(tx, actor.organizationId, q.customerId);

  const { doc: repriced, subtotal, complete } = priceItems(
    lists,
    doc.items.map((i) => ({ ...itemHead(i), parts: i.parts.map((p) => ({ label: p.label, spec: p.spec })) })),
  );
  if (!complete) {
    const bad = repriced.items.flatMap((i) => i.parts.filter((p) => p.error).map((p) => `${i.title} › ${p.label}: ${p.error}`));
    throw new QuotationError(`Some items cannot be priced. Fix them before finalising. ${bad.slice(0, 3).join("; ")}`.trim());
  }
  if (doc.notes) repriced.notes = doc.notes;
  if (doc.gstPercent) repriced.gstPercent = doc.gstPercent;
  if (doc.legacyTotal) repriced.legacyTotal = doc.legacyTotal;
  if (doc.extraRows?.length) repriced.extraRows = doc.extraRows;
  const t = totalsOf(Math.round((subtotal + extraRowsTotal(repriced.extraRows)) * 100) / 100, repriced.gstPercent);

  const org = await ensureCurrentPeriod(tx, lockedOrg);
  const rule = finaliseCost(q, await getCreditSettings(tx));
  if (rule.cost > confirmedCost) {
    throw new QuotationError(`The cost changed to ${rule.cost} credit(s) (${rule.why}). Review and confirm again.`);
  }
  await debit(tx, org, { cost: rule.cost, reason: rule.reason, quotationId: q.id, revision, userId: actor.userId, note: rule.why });

  const now = new Date();
  let number = q.number;
  if (!number) {
    const seq = org.quotationSeq + 1;
    await tx.organization.update({ where: { id: org.id }, data: { quotationSeq: seq } });
    number = `Q-${now.getFullYear()}-${String(seq).padStart(5, "0")}`;
  }
  return tx.quotation.update({
    where: { id: q.id },
    data: {
      status: "FINALISED",
      number,
      revision,
      finalisedAt: now,
      firstFinalisedAt: rule.legacyFree ? now : (q.firstFinalisedAt ?? now),
      freeRevisionsUsed: rule.legacyFree ? 0 : rule.usesFreeRevision ? q.freeRevisionsUsed + 1 : q.freeRevisionsUsed,
      legacyFreeRevisionUsed: rule.legacyFree ? true : undefined,
      subtotal: decimal(t.subtotal),
      taxAmount: decimal(t.tax),
      total: decimal(t.total),
      itemsJson: repriced as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
    },
  });
}

/** Finalises a saved draft. */
export async function finalise(actor: Actor, id: string, expected: Expected & { confirmedCost: number }) {
  needPerm(actor, "quotations.finalise", "You do not have permission to finalise quotations.");
  const lists = await listsForOrg(actor.organizationId);
  return prisma.$transaction(async (tx) => {
    const org = await lockOrganization(tx, actor.organizationId);
    const q = await lockQuotation(tx, actor, id);
    expectState(q, "DRAFT", expected);
    return completeFinalise(tx, actor, org, q, q.itemsJson as QuotationDoc, lists, q.revision, expected.confirmedCost);
  }, TX_OPTIONS);
}

/**
 * Replaces a FINALISED quotation with the edited form as the next revision, in one step: until this succeeds
 * the finalised version (and the customer's link to it) stays as it was. Same number, same customer.
 */
export async function revise(actor: Actor, id: string, expected: Expected & { confirmedCost: number }, input: unknown) {
  needPerm(actor, "quotations.edit", "You do not have permission to create or edit quotations.");
  needPerm(actor, "quotations.finalise", "You do not have permission to finalise quotations.");
  const data = parseDraft(input);
  const lists = await listsForOrg(actor.organizationId);
  return prisma.$transaction(async (tx) => {
    const org = await lockOrganization(tx, actor.organizationId);
    const q = await lockQuotation(tx, actor, id);
    expectState(q, "FINALISED", expected);
    if ((data.customerId ?? null) !== q.customerId) {
      throw new QuotationError("A finalised quotation's customer cannot change. Use “Duplicate as new”.");
    }
    const doc: QuotationDoc = {
      version: 1,
      items: data.items.map((i) => ({ ...itemHead(i), total: null, parts: i.parts.map((p) => ({ label: p.label, spec: p.spec, result: null, error: null })) })),
      notes: data.notes,
      gstPercent: data.gstPercent,
      extraRows: data.extraRows,
      legacyTotal: (q.itemsJson as QuotationDoc | null)?.legacyTotal,
    };
    return completeFinalise(tx, actor, org, q, doc, lists, q.revision + 1, expected.confirmedCost);
  }, TX_OPTIONS);
}

/** quotations.cancel; current revision only; within 24 h of its finalise. CANCELLED is final. */
export async function cancel(actor: Actor, id: string, expected: Expected) {
  needPerm(actor, "quotations.cancel", "You do not have permission to cancel quotations.");
  return prisma.$transaction(async (tx) => {
    let org = await lockOrganization(tx, actor.organizationId);
    const q = await lockQuotation(tx, actor, id);
    expectState(q, "FINALISED", expected);
    if (!q.finalisedAt || Date.now() - q.finalisedAt.getTime() > CANCEL_WINDOW_MS) {
      throw new QuotationError("A quotation can only be cancelled within 24 hours of finalising.");
    }
    org = await ensureCurrentPeriod(tx, org);
    await refund(tx, org, { quotationId: q.id, revision: q.revision, userId: actor.userId });
    return tx.quotation.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), version: { increment: 1 } } });
  }, TX_OPTIONS);
}

/** A fresh draft with the same items (customer may be changed); it is charged as a new quotation. */
export async function duplicate(actor: Actor, id: string, customerId?: string | null) {
  needPerm(actor, "quotations.edit", "You do not have permission to create or edit quotations.");
  const src = await prisma.quotation.findFirst({ where: { id, organizationId: actor.organizationId } });
  if (!src) throw new QuotationError("Quotation not found");
  const doc = src.itemsJson as QuotationDoc;
  return createDraft(actor, {
    customerId: customerId === undefined ? src.customerId : customerId,
    items: doc.items.map((i) => ({ ...itemHead(i), parts: i.parts.map((p) => ({ label: p.label, spec: p.spec })) })),
    notes: doc.notes,
    gstPercent: doc.gstPercent,
    extraRows: doc.extraRows,
  });
}

/** Only drafts that were never finalised can be deleted. */
export async function deleteDraft(actor: Actor, id: string, expected: Expected) {
  needPerm(actor, "quotations.edit", "You do not have permission to create or edit quotations.");
  return prisma.$transaction(async (tx) => {
    const q = await lockQuotation(tx, actor, id);
    expectState(q, "DRAFT", expected);
    if (q.firstFinalisedAt || q.number) throw new QuotationError("A quotation that was finalised cannot be deleted.");
    await tx.quotation.delete({ where: { id } });
  }, TX_OPTIONS);
}

export { CreditError };
