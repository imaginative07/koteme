import { z } from "zod";
import type { TenantDb } from "@/lib/tenancy/tenant-db";
import { JobError, deleteJob, recordPayment, setWorkStatus } from "./service";

/** Most jobs one bulk action may touch. */
export const BULK_JOB_LIMIT = 200;
const METHODS = ["cash", "upi", "bank", "cheque", "other"] as const;

export type BulkJobOp = { op: "paid"; method?: string } | { op: "status"; status: "PENDING" | "COMPLETED" | "DELIVERED" } | { op: "delete" };
export type BulkOutcome = { id: string; title: string; outcome: "done" | "skipped" | "failed"; reason?: string };

/**
 * Applies one action to several of a customer's jobs. The caller has already checked the permission for the action.
 * Everything is re-read here: only jobs that belong to this unit AND this customer are touched, the amount to pay
 * comes from the database (never from the client), and each job is its own step so one failure does not undo the rest.
 * Status changes are silent: the customer is NOT messaged (unlike changing one job).
 */
export async function bulkJobs(
  db: TenantDb,
  actor: { organizationId: string; userId: string },
  input: { customerId: string; ids: string[] } & BulkJobOp,
): Promise<BulkOutcome[]> {
  const ids = [...new Set(input.ids.map(String).filter(Boolean))];
  if (ids.length === 0) throw new JobError("Select at least one job.");
  if (ids.length > BULK_JOB_LIMIT) throw new JobError(`Select at most ${BULK_JOB_LIMIT} jobs at a time.`);
  const method = input.op === "paid" ? (z.enum(METHODS).safeParse(input.method ?? "cash").data ?? null) : null;
  if (input.op === "paid" && !method) throw new JobError("Choose how the payment was received.");

  const jobs = await db.job.findMany({ where: { id: { in: ids }, customerId: input.customerId, deletedAt: null }, select: { id: true, title: true, amount: true, balance: true, workStatus: true } });
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const out: BulkOutcome[] = [];

  for (const id of ids) {
    const job = byId.get(id);
    if (!job) {
      out.push({ id, title: "Job", outcome: "skipped", reason: "Not found for this customer" });
      continue;
    }
    try {
      if (input.op === "paid") {
        if (job.amount === null) {
          out.push({ id, title: job.title, outcome: "skipped", reason: "No amount set" });
          continue;
        }
        const balance = Number(job.balance ?? 0);
        if (!(balance > 0)) {
          out.push({ id, title: job.title, outcome: "skipped", reason: "Nothing due" });
          continue;
        }
        // The full remaining balance, as a fixed 2-decimal string; recordPayment's guarded UPDATE refuses an overpayment.
        await recordPayment(actor, id, { amount: balance.toFixed(2), method, note: "Marked as paid (bulk)" });
      } else if (input.op === "status") {
        const r = await setWorkStatus(db, id, input.status);
        if (!r.changed) {
          out.push({ id, title: job.title, outcome: "skipped", reason: "Already " + input.status.toLowerCase() });
          continue;
        }
      } else {
        await deleteJob(db, id);
      }
      out.push({ id, title: job.title, outcome: "done" });
    } catch (e) {
      // Any error stays with this job: the ones already done are real (money moved), so the user must still see the list.
      if (e instanceof JobError) out.push({ id, title: job.title, outcome: "failed", reason: e.message });
      else {
        console.error(`[bulk-jobs] ${input.op} failed for job ${id}:`, e);
        out.push({ id, title: job.title, outcome: "failed", reason: "Could not save this job. Check it and try again." });
      }
    }
  }
  return out;
}

export function summarise(outcomes: BulkOutcome[]) {
  return {
    done: outcomes.filter((o) => o.outcome === "done").length,
    skipped: outcomes.filter((o) => o.outcome === "skipped"),
    failed: outcomes.filter((o) => o.outcome === "failed"),
  };
}
