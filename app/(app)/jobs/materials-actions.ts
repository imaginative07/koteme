"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { InventoryError, type InvActor } from "@/modules/inventory/service";
import { issueToJob, rerunAutoIssue, returnFromJob } from "@/modules/inventory/job-materials";

async function actor(): Promise<InvActor> {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

async function run(jobId: string, ok: string, fn: () => Promise<unknown>) {
  const back = (k: string, m: string): never => redirect(`/jobs/${jobId}?${k}=${encodeURIComponent(m)}#materials`);
  try {
    await fn();
  } catch (e) {
    if (e instanceof InventoryError) back("error", e.message);
    throw e;
  }
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/inventory", "layout");
  revalidatePath("/dashboard");
  back("ok", ok);
}

export async function issueToJobAction(f: FormData) {
  const a = await actor();
  const jobId = s(f, "jobId");
  await run(jobId, "Issued to the job.", () => issueToJob(a, jobId, { itemId: s(f, "itemId"), qty: s(f, "qty"), materialId: s(f, "materialId"), note: s(f, "note") }));
}
export async function returnFromJobAction(f: FormData) {
  const a = await actor();
  const jobId = s(f, "jobId");
  await run(jobId, "Returned to stock.", () => returnFromJob(a, jobId, { itemId: s(f, "itemId"), qty: s(f, "qty"), note: s(f, "note") }));
}
export async function rerunAutoIssueAction(f: FormData) {
  const a = await actor();
  const jobId = s(f, "jobId");
  await run(jobId, "Paper worked out from the quotation.", async () => {
    const r = await rerunAutoIssue(a, jobId);
    if ("skipped" in r && r.skipped) {
      const why: Record<string, string> = { plan: "Inventory is on the Pro and Max plans.", done: "Paper was already worked out for this job.", "no-quotation": "This job has no quotation.", "no-paper": "The quotation has no paper lines (old imported quotations only keep their total — re-price it to get paper)." };
      throw new InventoryError(why[r.skipped] ?? "Nothing to work out.");
    }
  });
}
