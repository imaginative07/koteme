import type { Prisma } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db/prisma";

/**
 * Credit accounting (docs/architecture/08 + 14). Every function here runs INSIDE a transaction that
 * already holds the Organization row lock (`lockOrganization`). Lock order everywhere:
 * Organization → Quotation. Transactions use READ COMMITTED so plain reads after a lock see the
 * latest committed data.
 */

export const TX_OPTIONS = { isolationLevel: "ReadCommitted" as Prisma.TransactionIsolationLevel, timeout: 15_000 };

export class CreditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreditError";
  }
}

export type CreditSettings = { createCost: number; revisionCost: number; freeRevisions: number; revisionWindowDays: number };
const DEFAULTS: CreditSettings = { createCost: 4, revisionCost: 2, freeRevisions: 2, revisionWindowDays: 30 };
export const PERIOD_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export async function getCreditSettings(db: Tx | typeof prisma = prisma): Promise<CreditSettings> {
  const rows = await db.platformSetting.findMany({ where: { key: { startsWith: "credits." } } });
  const out = { ...DEFAULTS };
  for (const r of rows) {
    const k = r.key.slice("credits.".length) as keyof CreditSettings;
    if (k in out && typeof r.value === "number" && Number.isInteger(r.value) && r.value >= 0) out[k] = r.value;
  }
  return out;
}

/**
 * Credits the unit has right now, read-only: if the monthly period has ended (or never started) the plan's
 * allowance is what the next credit action would grant, so that is what we show. Same rule as ensureCurrentPeriod.
 * (A plan that expired is only settled by syncPlan at the next credit action.)
 */
export function creditsLeft(org: { monthlyCredits: number; bonusCredits: number; currentPeriodStart: Date | null; plan: { creditsPerMonth: number } | null }, now = new Date()): number {
  const rolled = !!org.plan && (!org.currentPeriodStart || now.getTime() - org.currentPeriodStart.getTime() >= PERIOD_DAYS * DAY);
  return (rolled ? org.plan!.creditsPerMonth : org.monthlyCredits) + org.bonusCredits;
}

export type LockedOrg = { id: string; planId: string | null; monthlyCredits: number; bonusCredits: number; currentPeriodStart: Date | null; quotationSeq: number };

/** SELECT … FOR UPDATE on the unit row. Must be the first statement of the transaction. */
export async function lockOrganization(tx: Tx, organizationId: string): Promise<LockedOrg> {
  const rows = await tx.$queryRaw<LockedOrg[]>`
    SELECT id, planId, monthlyCredits, bonusCredits, currentPeriodStart, quotationSeq
    FROM Organization WHERE id = ${organizationId} FOR UPDATE`;
  if (rows.length !== 1) throw new CreditError("Printing unit not found");
  const r = rows[0];
  return {
    ...r,
    monthlyCredits: Number(r.monthlyCredits),
    bonusCredits: Number(r.bonusCredits),
    quotationSeq: Number(r.quotationSeq),
    currentPeriodStart: r.currentPeriodStart ? new Date(r.currentPeriodStart) : null,
  };
}

/** The plan in effect now: the SUCCESS subscription covering `now`, else the default (Free) plan. */
export async function effectivePlan(tx: Tx, organizationId: string, now: Date) {
  const sub = await tx.subscription.findFirst({
    where: { organizationId, status: "SUCCESS", startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: { startsAt: "desc" },
  });
  if (sub) return { planId: sub.planId, creditsPerMonth: sub.creditsPerMonth, subscription: sub };
  const free = await tx.plan.findFirst({ where: { isDefault: true } });
  return { planId: free?.id ?? null, creditsPerMonth: free?.creditsPerMonth ?? 0, subscription: null };
}

/**
 * Moves the unit to the plan in effect (paid period covering now, else Free). On a change: unused
 * monthly credits expire and the new plan's allowance is granted with a fresh period starting now.
 * Must run under the Organization lock, before any period/credit decision (review fix, doc 15).
 */
export async function syncPlan(tx: Tx, org: LockedOrg, now = new Date()): Promise<LockedOrg> {
  const eff = await effectivePlan(tx, org.id, now);
  if (!eff.planId || eff.planId === org.planId) return org;
  if (org.monthlyCredits !== 0) {
    await tx.creditLedger.create({
      data: { organizationId: org.id, delta: -org.monthlyCredits, monthlyDelta: -org.monthlyCredits, reason: "EXPIRY", bucket: "MONTHLY", periodStart: now, note: "Plan changed: unused monthly credits expired" },
    });
  }
  await tx.creditLedger.create({
    data: { organizationId: org.id, delta: eff.creditsPerMonth, monthlyDelta: eff.creditsPerMonth, reason: "PLAN_GRANT", bucket: "MONTHLY", periodStart: now, subscriptionId: eff.subscription?.id, note: "Plan changed: new monthly allowance" },
  });
  await tx.organization.update({ where: { id: org.id }, data: { planId: eff.planId, monthlyCredits: eff.creditsPerMonth, currentPeriodStart: now } });
  return { ...org, planId: eff.planId, monthlyCredits: eff.creditsPerMonth, currentPeriodStart: now };
}

/**
 * Rolls the monthly allowance forward if the current period has ended. Jumps straight to the latest
 * period start (start + k·30d ≤ now): one EXPIRY of the balance read under the lock + one PLAN_GRANT.
 * Idempotent: checks for an existing grant row instead of relying on a unique-key error.
 */
export async function ensureCurrentPeriod(tx: Tx, input: LockedOrg, now = new Date()): Promise<LockedOrg> {
  const org = await syncPlan(tx, input, now); // plan expiry / renewal start first (before the early return)
  if (!org.planId) return org;
  const start = org.currentPeriodStart ?? now;
  const elapsed = Math.floor((now.getTime() - start.getTime()) / (PERIOD_DAYS * DAY));
  if (org.currentPeriodStart && elapsed < 1) return org;
  const newStart = org.currentPeriodStart ? new Date(start.getTime() + elapsed * PERIOD_DAYS * DAY) : now;
  const exists = await tx.creditLedger.findFirst({ where: { organizationId: org.id, reason: "PLAN_GRANT", periodStart: newStart } });
  if (exists) return org;
  const grant = (await effectivePlan(tx, org.id, now)).creditsPerMonth; // paid: purchase snapshot; Free: plan
  if (org.monthlyCredits !== 0) {
    await tx.creditLedger.create({
      data: { organizationId: org.id, delta: -org.monthlyCredits, monthlyDelta: -org.monthlyCredits, reason: "EXPIRY", bucket: "MONTHLY", periodStart: newStart, note: "Unused monthly credits expired" },
    });
  }
  await tx.creditLedger.create({
    data: { organizationId: org.id, delta: grant, monthlyDelta: grant, reason: "PLAN_GRANT", bucket: "MONTHLY", periodStart: newStart, note: "Monthly plan allowance" },
  });
  await tx.organization.update({ where: { id: org.id }, data: { monthlyCredits: grant, currentPeriodStart: newStart } });
  return { ...org, monthlyCredits: grant, currentPeriodStart: newStart };
}

const bucketOf = (m: number, b: number) => (m !== 0 && b !== 0 ? "MIXED" : b !== 0 ? "BONUS" : "MONTHLY");

/** Debits `cost` credits (monthly first, then bonus) and writes ONE ledger row for (quotation, revision, reason). */
export async function debit(
  tx: Tx,
  org: LockedOrg,
  args: { cost: number; reason: "QUOTATION" | "QUOTATION_REVISION"; quotationId: string; revision: number; userId: string; note?: string },
) {
  if (args.cost < 0) throw new CreditError("Invalid cost");
  if (args.cost > org.monthlyCredits + org.bonusCredits) {
    throw new CreditError(`Not enough credits: this needs ${args.cost}, you have ${org.monthlyCredits + org.bonusCredits}.`);
  }
  const fromMonthly = Math.min(org.monthlyCredits, args.cost);
  const fromBonus = args.cost - fromMonthly;
  await tx.creditLedger.create({
    data: {
      organizationId: org.id,
      delta: -args.cost,
      monthlyDelta: -fromMonthly,
      bonusDelta: -fromBonus,
      reason: args.reason,
      bucket: bucketOf(fromMonthly, fromBonus),
      quotationId: args.quotationId,
      revision: args.revision,
      createdById: args.userId,
      note: args.note,
    },
  });
  if (args.cost > 0) {
    await tx.organization.update({
      where: { id: org.id },
      data: { monthlyCredits: { decrement: fromMonthly }, bonusCredits: { decrement: fromBonus } },
    });
  }
  return { fromMonthly, fromBonus };
}

/**
 * Refunds the charge of one quotation revision to the buckets it came from. The monthly part is
 * dropped if the period rolled over since the charge (those credits would have expired anyway).
 * Always writes the refund row when the charge row exists (audit), even if it returns 0.
 */
export async function refund(tx: Tx, org: LockedOrg, args: { quotationId: string; revision: number; userId: string }) {
  const charge = await tx.creditLedger.findFirst({
    where: { organizationId: org.id, quotationId: args.quotationId, revision: args.revision, reason: { in: ["QUOTATION", "QUOTATION_REVISION"] } },
  });
  if (!charge) return { monthly: 0, bonus: 0 };
  const samePeriod = !!org.currentPeriodStart && charge.createdAt >= org.currentPeriodStart;
  const monthly = samePeriod ? -charge.monthlyDelta : 0;
  const bonus = -charge.bonusDelta;
  await tx.creditLedger.create({
    data: {
      organizationId: org.id,
      delta: monthly + bonus,
      monthlyDelta: monthly,
      bonusDelta: bonus,
      reason: "QUOTATION_REFUND",
      bucket: bucketOf(monthly, bonus),
      quotationId: args.quotationId,
      revision: args.revision,
      createdById: args.userId,
      note: samePeriod ? "Cancelled within 24 h" : "Cancelled within 24 h (monthly part expired with the period)",
    },
  });
  if (monthly || bonus) {
    await tx.organization.update({ where: { id: org.id }, data: { monthlyCredits: { increment: monthly }, bonusCredits: { increment: bonus } } });
  }
  return { monthly, bonus };
}
