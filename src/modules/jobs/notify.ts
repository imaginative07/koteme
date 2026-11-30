import type { WorkStatus } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { toE164, type WhatsAppSender } from "@/lib/notify/whatsapp";

/** Max WhatsApp messages a unit sends per day (protects the shared sending number from abuse). */
export const WHATSAPP_DAILY_LIMIT = 300;

const PHRASE: Record<WorkStatus, string> = {
  PENDING: "has been received and is pending",
  ONGOING: "is now in progress",
  COMPLETED: "is ready",
  DELIVERED: "has been delivered",
};

export function statusMessage(p: { name: string; job: string; unit: string; status: WorkStatus; unitPhone?: string | null }) {
  const contact = p.unitPhone ? ` For any questions call ${p.unitPhone}.` : "";
  return `Hello ${p.name}, your order "${p.job}" with ${p.unit} ${PHRASE[p.status]}.${contact} Thank you.`;
}

export type NotifyResult = { sent: true } | { sent: false; reason: string };

/**
 * WhatsApps the job's customer about its new status (old-app behaviour), if the unit has it switched
 * on, the provider is set up and the customer has a usable number. Never throws: a failed message
 * must not undo the status change. Every attempt is logged.
 */
export async function notifyJobStatus(sender: WhatsAppSender, p: { organizationId: string; jobId: string; status: WorkStatus; userId?: string }): Promise<NotifyResult> {
  const [job, org] = await Promise.all([
    prisma.job.findFirst({
      where: { id: p.jobId, organizationId: p.organizationId },
      select: { title: true, customer: { select: { companyName: true, contactPerson: true, whatsapp: true, mobile: true } } },
    }),
    prisma.organization.findUnique({ where: { id: p.organizationId }, select: { name: true, phone: true, whatsappOnStatus: true } }),
  ]);
  if (!job || !org) return { sent: false, reason: "Job not found" };
  if (!org.whatsappOnStatus) return { sent: false, reason: "WhatsApp updates are off in Settings" };
  if (!sender.configured()) return { sent: false, reason: "WhatsApp is not set up yet" };
  const to = toE164(job.customer.whatsapp) ?? toE164(job.customer.mobile);
  if (!to) return { sent: false, reason: "The customer has no valid WhatsApp or mobile number" };
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  if ((await prisma.messageLog.count({ where: { organizationId: p.organizationId, channel: "whatsapp", createdAt: { gt: since } } })) >= WHATSAPP_DAILY_LIMIT) {
    return { sent: false, reason: "Daily WhatsApp limit reached" };
  }
  const body = statusMessage({ name: job.customer.contactPerson || job.customer.companyName, job: job.title, unit: org.name, status: p.status, unitPhone: org.phone });
  const r = await sender.send(to, body);
  await prisma.messageLog.create({
    data: { organizationId: p.organizationId, jobId: p.jobId, channel: "whatsapp", recipient: to, status: r.ok ? "SENT" : "FAILED", error: r.ok ? null : r.error.slice(0, 300), sentById: p.userId ?? null },
  });
  return r.ok ? { sent: true } : { sent: false, reason: r.error };
}
