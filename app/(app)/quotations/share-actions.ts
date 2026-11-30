"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireTenantWith } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import { ultraMsgFromEnv } from "@/lib/notify/whatsapp";
import { ShareError, createShareLink, revokeShareLink, sendQuotationAutomatically } from "@/modules/quotations/share";

const NO_SEND = "You do not have permission to send quotations.";

/** Sending (WhatsApp, links) needs quotations.send. */
async function actor() {
  const { user, organization, can } = await requireTenantWith();
  return { userId: user.id, organizationId: organization.id, allowed: can("quotations.send") };
}

/** Creates a fresh 30-day link and returns the message to edit before opening WhatsApp. */
export async function prepareWhatsAppAction(quotationId: string): Promise<{ ok: true; message: string; phone: string | null } | { ok: false; error: string }> {
  const a = await actor();
  if (!a.allowed) return { ok: false, error: NO_SEND };
  if (!rateLimit(`share-link:${a.userId}`, 30, 60 * 60 * 1000)) return { ok: false, error: "Too many links this hour. Try again later." };
  try {
    const r = await createShareLink(a, String(quotationId));
    revalidatePath(`/quotations/${quotationId}`);
    return { ok: true, message: r.message, phone: r.phone };
  } catch (e) {
    if (e instanceof ShareError) return { ok: false, error: e.message };
    throw e;
  }
}

/** Sends from Koteme's WhatsApp number to the customer's saved number (limits inside). */
export async function autoSendAction(quotationId: string, message: string): Promise<{ ok: true; note: string } | { ok: false; error: string }> {
  const a = await actor();
  if (!a.allowed) return { ok: false, error: NO_SEND };
  if (!rateLimit(`share-auto:${a.userId}`, 10, 60 * 60 * 1000)) return { ok: false, error: "Too many automatic sends this hour. Try again later." };
  try {
    const r = await sendQuotationAutomatically(ultraMsgFromEnv(), a, String(quotationId), String(message ?? "").slice(0, 2000));
    revalidatePath(`/quotations/${quotationId}`);
    if (r.sent === false) return { ok: false, error: r.reason };
    return { ok: true, note: r.sent === "pdf" ? "Sent on WhatsApp with the PDF attached." : "Sent on WhatsApp with the link (the PDF could not be attached)." };
  } catch (e) {
    if (e instanceof ShareError) return { ok: false, error: e.message };
    throw e;
  }
}

export async function revokeShareAction(form: FormData) {
  const a = await actor();
  const q = String(form.get("quotationId") ?? "");
  if (!a.allowed) redirect(`/quotations/${q}?error=${encodeURIComponent(NO_SEND)}`);
  try {
    await revokeShareLink(a, String(form.get("shareId") ?? ""));
  } catch (e) {
    if (e instanceof ShareError) redirect(`/quotations/${q}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  revalidatePath(`/quotations/${q}`);
  redirect(`/quotations/${q}#send`);
}
