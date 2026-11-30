"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/auth/session";
import { JobError, recordPayment, createJob, deleteJob, setWorkStatus, updateJob } from "@/modules/jobs/service";
import type { FormState } from "@/components/ui/form";
import { ultraMsgFromEnv } from "@/lib/notify/whatsapp";
import { notifyJobStatus, type NotifyResult } from "@/modules/jobs/notify";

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
  const { db, user } = await requireTenant();
  const id = String(form.get("id") ?? "");
  try {
    if (id) await updateJob(db, id, fields(form), user.id);
    else await createJob(db, fields(form), user.id);
  } catch (e) {
    if (e instanceof JobError) return { error: e.message };
    throw e;
  }
  revalidatePath("/jobs");
  redirect(id ? `/jobs/${id}?saved=1` : "/jobs?saved=1");
}

export async function deleteJobAction(form: FormData) {
  const { db, role } = await requireTenant();
  const id = String(form.get("id") ?? "");
  if (role !== "OWNER") redirect(`/jobs/${id}?error=${encodeURIComponent("Only the owner can delete jobs")}`);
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
  const { db, organization, user } = await requireTenant();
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
  const { organization, user } = await requireTenant();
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
