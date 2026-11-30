import { Prisma, WorkStatus } from "@prisma/client";
import { z } from "zod";
import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { prisma } from "@/lib/db/prisma";

export class JobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobError";
  }
}

export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  PENDING: "Pending",
  ONGOING: "On-going",
  COMPLETED: "Completed",
  DELIVERED: "Delivered",
};

const money = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v) => (v === undefined || v === "" ? null : String(v).trim()))
  .refine((v) => v === null || /^\d{1,10}(\.\d{1,2})?$/.test(v), "Amounts must be positive numbers with at most 2 decimals");
const date = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || !Number.isNaN(Date.parse(v)), "Enter a valid date");

export const jobSchema = z
  .object({
    customerId: z.string().min(1, "Choose a customer"),
    quotationId: z.string().min(1).optional().transform((v) => v || null),
    title: z.string().trim().min(2, "Describe the job").max(260),
    description: z.string().trim().max(2000).optional().transform((v) => v || null),
    quantity: z.union([z.string(), z.number()]).optional().transform((v) => (v === undefined || v === "" ? null : Number(v)))
      .refine((v) => v === null || (Number.isInteger(v) && v > 0 && v < 100_000_000), "Quantity must be a whole number"),
    amount: money,
    paid: money,
    orderDate: date,
    deliveryDate: date,
    workStatus: z.enum(WorkStatus).default("PENDING"),
  })
  .refine((j) => !(j.amount !== null && j.paid !== null && Number(j.paid) > Number(j.amount)), { message: "Paid cannot be more than the amount", path: ["paid"] });

function parse(input: unknown) {
  const r = jobSchema.safeParse(input);
  if (!r.success) throw new JobError(r.error.issues[0]?.message ?? "Invalid job");
  return r.data;
}

/** Balance is always computed here (amount − paid), never taken from the client. */
function toData(j: ReturnType<typeof parse>) {
  const d = (v: string | null) => (v === null ? null : new Prisma.Decimal(v));
  const balance = j.amount === null ? null : new Prisma.Decimal(j.amount).minus(j.paid ?? 0);
  return {
    customerId: j.customerId,
    quotationId: j.quotationId,
    title: j.title,
    description: j.description,
    quantity: j.quantity,
    amount: d(j.amount),
    paid: d(j.paid),
    balance,
    orderDate: j.orderDate ? new Date(j.orderDate) : null,
    deliveryDate: j.deliveryDate ? new Date(j.deliveryDate) : null,
    workStatus: j.workStatus,
  };
}

/**
 * References must belong to the same unit (tenantDb + composite FKs). A job may keep its existing
 * customer after that customer was removed (so payments can still be recorded); new links need an
 * active customer. A linked quotation must be FINALISED and for the same customer.
 */
async function assertRefs(db: TenantDb, j: ReturnType<typeof parse>, current?: { customerId: string; quotationId: string | null }) {
  const keepingDeleted = current?.customerId === j.customerId;
  const c = await db.customer.findFirst({ where: { id: j.customerId, ...(keepingDeleted ? {} : { deletedAt: null }) }, select: { id: true } });
  if (!c) throw new JobError("Customer not found");
  if (j.quotationId && j.quotationId !== current?.quotationId) {
    const q = await db.quotation.findFirst({ where: { id: j.quotationId }, select: { id: true, customerId: true, status: true } });
    if (!q) throw new JobError("Quotation not found");
    if (q.status !== "FINALISED") throw new JobError("Only a finalised quotation can be linked to a job");
    if (q.customerId !== j.customerId) throw new JobError("The quotation belongs to a different customer");
  } else if (j.quotationId && current?.quotationId === j.quotationId && current.customerId !== j.customerId) {
    throw new JobError("The quotation belongs to a different customer");
  }
}

export async function createJob(db: TenantDb, input: unknown, userId?: string) {
  const j = parse(input);
  await assertRefs(db, j);
  const job = await db.job.create({ data: toData(j) as never });
  // An advance entered with the new job counts as money received today.
  if (j.paid !== null && Number(j.paid) > 0) {
    await db.jobPayment.create({ data: { jobId: job.id, amount: new Prisma.Decimal(j.paid), note: "Entered with the new job", createdById: userId ?? null } as never });
  }
  return job;
}

export async function updateJob(db: TenantDb, id: string, input: unknown, userId?: string) {
  const j = parse(input);
  const current = await db.job.findFirst({ where: { id, deletedAt: null }, select: { customerId: true, quotationId: true, paid: true } });
  if (!current) throw new JobError("Job not found");
  await assertRefs(db, j, current);
  const { count } = await db.job.updateMany({ where: { id, deletedAt: null }, data: toData(j) });
  if (count !== 1) throw new JobError("Job not found");
  // Keep the payments log in step when "Paid" is edited directly (a decrease is logged as a correction).
  const delta = new Prisma.Decimal(j.paid ?? 0).minus(current.paid ?? 0);
  if (!delta.isZero()) {
    await db.jobPayment.create({ data: { jobId: id, amount: delta, note: delta.isNegative() ? "Correction: paid amount reduced on the job form" : "Paid amount edited on the job form", createdById: userId ?? null } as never });
  }
}

const METHODS = ["cash", "upi", "bank", "cheque", "other"] as const;
export const PAYMENT_METHOD_LABEL: Record<(typeof METHODS)[number], string> = { cash: "Cash", upi: "UPI", bank: "Bank transfer", cheque: "Cheque", other: "Other" };
const paymentSchema = z.object({
  amount: z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter the amount received").refine((v) => Number(v) > 0, "Enter the amount received"),
  method: z.enum(METHODS).optional(),
  note: z.string().trim().max(200).optional().transform((v) => v || null),
  receivedOn: date,
});

/**
 * Records money received for a job: adds to Job.paid (never above the job amount) and logs it.
 * One SQL statement checks and updates, so two payments at once cannot overshoot the amount.
 */
export async function recordPayment(actor: { organizationId: string; userId: string }, jobId: string, input: unknown) {
  const p = paymentSchema.safeParse(input);
  if (!p.success) throw new JobError(p.error.issues[0]?.message ?? "Invalid payment");
  const amount = new Prisma.Decimal(p.data.amount);
  const today = new Date();
  // A date picked in the form is an India date: today → now; an earlier day → noon IST that day.
  const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(today);
  const day = p.data.receivedOn?.slice(0, 10);
  const receivedAt = !day || day === todayIst ? today : new Date(`${day}T12:00:00+05:30`);
  if (receivedAt.getTime() > today.getTime() + 60_000) throw new JobError("The payment date cannot be in the future");
  return prisma.$transaction(async (tx) => {
    const updated = await tx.$executeRaw`
      UPDATE Job SET balance = CASE WHEN amount IS NULL THEN NULL ELSE amount - (COALESCE(paid, 0) + ${amount}) END,
        paid = COALESCE(paid, 0) + ${amount} -- after balance: MySQL applies SET left to right
      WHERE id = ${jobId} AND organizationId = ${actor.organizationId} AND deletedAt IS NULL
        AND (amount IS NULL OR COALESCE(paid, 0) + ${amount} <= amount)`;
    if (updated !== 1) {
      const job = await tx.job.findFirst({ where: { id: jobId, organizationId: actor.organizationId, deletedAt: null }, select: { balance: true } });
      if (!job) throw new JobError("Job not found");
      throw new JobError(`That is more than the balance due (₹${Number(job.balance ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}).`);
    }
    return tx.jobPayment.create({
      data: { organizationId: actor.organizationId, jobId, amount, method: p.data.method ?? null, note: p.data.note, receivedAt, createdById: actor.userId },
    });
  });
}

/** Sets the work status; returns whether it actually changed (only a change notifies the customer). */
export async function setWorkStatus(db: TenantDb, id: string, status: unknown): Promise<{ changed: boolean; status: WorkStatus }> {
  const s = z.enum(WorkStatus).safeParse(status);
  if (!s.success) throw new JobError("Unknown work status");
  const before = await db.job.findFirst({ where: { id, deletedAt: null }, select: { workStatus: true } });
  if (!before) throw new JobError("Job not found");
  const { count } = await db.job.updateMany({ where: { id, deletedAt: null, workStatus: before.workStatus }, data: { workStatus: s.data } });
  if (count !== 1 && before.workStatus !== s.data) throw new JobError("The job changed meanwhile. Reload and try again.");
  return { changed: before.workStatus !== s.data, status: s.data };
}

export async function deleteJob(db: TenantDb, id: string) {
  // Stock issued to the job (inventory) must go back first, or it would be lost with the job.
  const held = await db.stockMovement.groupBy({ by: ["itemId"], where: { jobId: id }, _sum: { qty: true } });
  if (held.some((h) => Number(h._sum.qty ?? 0) < 0)) throw new JobError("This job still has stock issued to it. Return the unused stock in Materials first.");
  const { count } = await db.job.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
  if (count !== 1) throw new JobError("Job not found");
}

function jobWhere(filter: { status?: string; customerId?: string; search?: string }) {
  const status = z.enum(WorkStatus).safeParse(filter.status);
  const q = filter.search?.trim();
  return {
    deletedAt: null,
    ...(status.success ? { workStatus: status.data } : filter.status === "open" ? { workStatus: { in: ["PENDING", "ONGOING"] as WorkStatus[] } } : {}),
    ...(filter.status === "due" ? { balance: { gt: 0 } } : {}),
    ...(filter.customerId ? { customerId: filter.customerId } : {}),
    ...(q ? { OR: [{ title: { contains: q } }, { description: { contains: q } }, { customer: { companyName: { contains: q } } }] } : {}),
  };
}

/** Jobs: open work by nearest delivery, everything else newest first; all matching rows unless a page is given. */
export async function listJobs(db: TenantDb, filter: { status?: string; customerId?: string; search?: string }, page?: { skip: number; take: number }) {
  return db.job.findMany({
    where: jobWhere(filter),
    include: { customer: { select: { companyName: true } } },
    orderBy: filter.status === "due"
      ? [{ balance: "desc" as const }]
      : ["open", "PENDING", "ONGOING"].includes(filter.status ?? "")
      ? [{ deliveryDate: { sort: "asc" as const, nulls: "last" as const } }, { createdAt: "desc" as const }]
      : [{ createdAt: "desc" as const }],
    ...(page ?? {}),
  });
}
export function countJobs(db: TenantDb, filter: { status?: string; customerId?: string; search?: string }) {
  return db.job.count({ where: jobWhere(filter) });
}
