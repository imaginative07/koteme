"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { JobError, recordPayment, createJob, deleteJob, setWorkStatus, updateJob } from "@/modules/jobs/service";
import type { FormState } from "@/components/ui/form";
import { ultraMsgFromEnv } from "@/lib/notify/whatsapp";
import { notifyJobStatus, type NotifyResult } from "@/modules/jobs/notify";
import { autoIssueForJob } from "@/modules/inventory/job-materials";

const fields = (f: FormData) => {
  const get = (k: string) => String(f.get(k) ?? "");
  return {
    customerId: get("customerId"),
    quotationId: get("quotationId") || undefined,
    title: get("title"),
    description: get("description"),
    quantity: get("quantity"),
    amount: get("amount"),
    paid: get("paid"),
    orderDate: get("orderDate"),
    deliveryDate: get("deliveryDate"),
    workStatus: get("workStatus") || undefined,
  };
};

export async function saveJobAction(_: FormState, form: FormData): Promise<FormState> {
  const { db, user, organization, role, permissions, can } = await requireTenantWith();
  if (!can("jobs.edit")) return { error: "You do not have permission to create or edit jobs." };
  const id = String(form.get("id") ?? "");
  const f = fields(form);
  // Amount needs jobs.money and "paid" needs jobs.payments: without them the stored values are kept
  // (a new job starts empty), so jobs.edit can never write money or payments.
  const cur = id ? await db.job.findFirst({ where: { id, deletedAt: null }, select: { amount: true, paid: true, quotationId: true } }) : null;
  // Linking / changing / removing a job's quotation needs quotations.view; otherwise the stored link is kept.
  if (!can("quotations.view")) f.quotationId = id ? (cur?.quotationId ?? undefined) : undefined;
  if (!can("jobs.money")) {
    // A new job from a quotation still gets the quotation's total (as before), set on the server.
    const q = !id && f.quotationId ? await db.quotation.findFirst({ where: { id: f.quotationId, status: "FINALISED" }, select: { total: true } }) : null;
    f.amount = q ? Number(q.total).toFixed(2) : (cur?.amount?.toFixed(2) ?? "");
  }
  if (!can("jobs.payments")) f.paid = cur?.paid?.toFixed(2) ?? "";
  let created: { id: string; quotationId: string | null } | null = null;
  try {
    if (id) await updateJob(db, id, f, user.id);
    else created = await createJob(db, f, user.id);
  } catch (e) {
    if (e instanceof JobError) return { error: e.message };
    throw e;
  }
  // Inventory (Pro/Max): paper from the job's quotation is issued as soon as the job exists. A failure
  // here never undoes the job — the job page shows the requirement and a "work out again" button.
  if (created?.quotationId) {
    try {
      await autoIssueForJob({ userId: user.id, organizationId: organization.id, role, permissions }, created.id);
    } catch (e) {
      console.error("[inventory] auto issue for job failed", created.id, e instanceof Error ? e.message : e);
    }
  }
  revalidatePath("/jobs");
  revalidatePath("/inventory", "layout");
  redirect(id ? `/jobs/${id}?saved=1` : "/jobs?saved=1");
}

export async function deleteJobAction(form: FormData) {
  const { db, can } = await requireTenantWith();
  const id = String(form.get("id") ?? "");
  if (!can("jobs.delete")) redirect(`/jobs/${id}?error=${encodeURIComponent("You do not have permission to remove jobs.")}`);
  try {
    await deleteJob(db, id);
  } catch (e) {
    if (e instanceof JobError) redirect(`/jobs?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath("/jobs");
  redirect("/jobs?deleted=1");
}

/** Status change straight from the jobs list (no page reload, keeps filters, search and page). */
export async function updateJobStatusAction(id: string, workStatus: string): Promise<{ ok: true; whatsapp: NotifyResult | null } | { ok: false; error: string }> {
  const { db, organization, user, can } = await requireTenantWith();
  if (!can("jobs.edit")) return { ok: false, error: "You do not have permission to change jobs." };
  let r: Awaited<ReturnType<typeof setWorkStatus>>;
  try {
    r = await setWorkStatus(db, String(id), workStatus);
  } catch (e) {
    if (e instanceof JobError) return { ok: false, error: e.message };
    throw e;
  }
  const whatsapp = r.changed ? await notifyJobStatus(ultraMsgFromEnv(), { organizationId: organization.id, jobId: String(id), status: r.status, userId: user.id }) : null;
  revalidatePath("/jobs");
  revalidatePath("/dashboard");
  return { ok: true, whatsapp };
}

export async function recordPaymentAction(_: { error?: string; message?: string } | undefined, form: FormData) {
  const { organization, user, can } = await requireTenantWith();
  if (!can("jobs.payments")) return { error: "You do not have permission to record payments." };
  const jobId = String(form.get("jobId") ?? "");
  try {
    await recordPayment({ organizationId: organization.id, userId: user.id }, jobId, {
      amount: String(form.get("amount") ?? ""),
      method: String(form.get("method") ?? "") || undefined,
      note: String(form.get("note") ?? ""),
      receivedOn: String(form.get("receivedOn") ?? ""),
    });
  } catch (e) {
    if (e instanceof JobError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/jobs");
  revalidatePath("/dashboard");
  return { message: "Payment recorded." };
}
