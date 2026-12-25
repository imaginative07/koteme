"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireTenant, requireTenantWith } from "@/lib/auth/session";
import { HEAVY_MESSAGE, allowHeavy } from "@/lib/heavy-limits";
import { computeItem, type ItemQuote } from "@/modules/pricing/compute";
import { listsForOrg } from "@/modules/pricing/lists";
import { PricingError } from "@/modules/pricing/types";
import { CreditError } from "@/modules/billing/credits";
import { quotationPdf } from "@/modules/quotations/document";
import { sendEmail } from "@/lib/notify/email";
import { quotationName } from "@/modules/quotations/name";
import { EmailLimitError, checkAndLogQuotationEmail } from "@/modules/quotations/email-limits";
import {
  QuotationError, cancel, createDraft, deleteDraft, duplicate, finalise, revise, saveDraft, type Actor, type QuotationDoc,
} from "@/modules/quotations/service";

async function actor(): Promise<Actor> {
  const { user, organization, role, permissions } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role, permissions };
}

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

function fail(error: unknown): { ok: false; error: string } {
  if (error instanceof QuotationError || error instanceof CreditError || error instanceof PricingError) return { ok: false, error: error.message };
  if (error instanceof z.ZodError) return { ok: false, error: "Reload the page and try again." };
  throw error;
}

/** Live price of one part while building (server-side engine, nothing stored). */
export async function previewPartAction(spec: unknown): Promise<Result<ItemQuote>> {
  const t = await requireTenantWith();
  if (!t.can("quotations.edit")) return { ok: false, error: "You do not have permission to create or edit quotations." };
  if (!allowHeavy("preview", t.user.id)) return { ok: false, error: HEAVY_MESSAGE };
  const a = { organizationId: t.organization.id };
  try {
    return { ok: true, data: computeItem(await listsForOrg(a.organizationId), spec) };
  } catch (e) {
    return fail(e);
  }
}

/** What the form needs after a save: the new version to work on, the saved total and any part the server could not price. */
type SavedDraft = { id: string; revision: number; version: number; total: number; unpriced: string[] };

export async function saveQuotationAction(id: string | null, expected: { revision: number; version: number }, input: unknown): Promise<Result<SavedDraft>> {
  const a = await actor();
  if (!allowHeavy("save", a.userId)) return { ok: false, error: HEAVY_MESSAGE };
  try {
    const exp = z.object({ revision: z.number().int().min(1), version: z.number().int().min(1) }).parse(expected);
    const q = id ? await saveDraft(a, id, exp, input) : await createDraft(a, input);
    revalidatePath("/quotations");
    const unpriced = (q.itemsJson as unknown as QuotationDoc).items.flatMap((i) => i.parts.filter((p) => p.error).map((p) => `${i.title} › ${p.label}: ${p.error}`));
    return { ok: true, data: { id: q.id, revision: q.revision, version: q.version, total: Number(q.total), unpriced } };
  } catch (e) {
    return fail(e);
  }
}

const lifecycle = z.object({
  id: z.string().min(1),
  revision: z.coerce.number().int().min(1),
  version: z.coerce.number().int().min(1),
  confirmedCost: z.coerce.number().int().min(0).default(0),
});
type Lifecycle = z.infer<typeof lifecycle>;

const parseLifecycle = (form: FormData) =>
  lifecycle.safeParse({ id: form.get("id"), revision: form.get("revision"), version: form.get("version"), confirmedCost: form.get("confirmedCost") ?? undefined });

async function run(form: FormData, fn: (a: Actor, id: string, e: Lifecycle) => Promise<{ id: string }>) {
  const p = parseLifecycle(form);
  if (!p.success) redirect("/quotations");
  let target = p.data.id;
  try {
    target = (await fn(await actor(), p.data.id, p.data)).id;
  } catch (e) {
    const r = fail(e);
    redirect(`/quotations/${p.data.id}?error=${encodeURIComponent(r.error)}`);
  }
  revalidatePath("/quotations");
  redirect(`/quotations/${target}`);
}

/** Finalises the saved draft; refused if it changed since or costs more than `confirmedCost`, the cost shown in the form. */
export async function finaliseAction(input: { id: string; revision: number; version: number; confirmedCost: number }): Promise<Result> {
  const a = await actor();
  if (!allowHeavy("save", a.userId)) return { ok: false, error: HEAVY_MESSAGE };
  try {
    // confirmedCost has no default here: a missing value must not pass as "confirmed free".
    const p = lifecycle.extend({ confirmedCost: z.number().int().min(0) }).parse(input);
    await finalise(a, p.id, p);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/quotations");
  return { ok: true };
}

/** Finalises an edit of a finalised quotation: the form replaces the stored version as the next revision. */
export async function reviseAction(expected: { id: string; revision: number; version: number; confirmedCost: number }, input: unknown): Promise<Result> {
  const a = await actor();
  if (!allowHeavy("save", a.userId)) return { ok: false, error: HEAVY_MESSAGE };
  try {
    const p = lifecycle.extend({ confirmedCost: z.number().int().min(0) }).parse(expected);
    await revise(a, p.id, p, input);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/quotations");
  return { ok: true };
}
export async function cancelAction(form: FormData) {
  await run(form, cancel);
}
export async function duplicateAction(form: FormData) {
  await run(form, (a, id) => {
    if (!allowHeavy("save", a.userId)) throw new QuotationError(HEAVY_MESSAGE);
    return duplicate(a, id);
  });
}
export async function deleteDraftAction(form: FormData) {
  const p = parseLifecycle(form);
  if (!p.success) redirect("/quotations");
  try {
    await deleteDraft(await actor(), p.data.id, p.data);
  } catch (e) {
    redirect(`/quotations/${p.data.id}?error=${encodeURIComponent(fail(e).error)}`);
  }
  revalidatePath("/quotations");
  redirect("/quotations");
}

const quickCustomer = z.object({
  companyName: z.string().trim().min(2, "Enter the customer's company or name").max(120),
  contactPerson: z.string().trim().max(80).optional(),
  mobile: z.string().trim().regex(/^\+?[0-9 ]{8,16}$/, "Enter a valid phone").optional().or(z.literal("")),
});

export async function quickAddCustomerAction(input: unknown): Promise<Result<{ id: string; companyName: string }>> {
  const { db, can } = await requireTenantWith();
  if (!can("customers.edit")) return { ok: false, error: "You do not have permission to add customers." };
  const p = quickCustomer.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid customer" };
  const c = await db.customer.create({
    data: { companyName: p.data.companyName, contactPerson: p.data.contactPerson || null, mobile: p.data.mobile || null } as never,
  });
  return { ok: true, data: { id: c.id, companyName: c.companyName } };
}

const sendSchema = z.object({ id: z.string().min(1), to: z.string().trim().pipe(z.email("Enter a valid email address")) });

/**
 * Emails a FINALISED quotation as a PDF attachment. Recipient defaults to the customer's email on the
 * form (the user can change it). Rate limited per unit. In development the email is only logged.
 */
export async function emailQuotationAction(form: FormData) {
  const { db, organization, user, can } = await requireTenantWith();
  if (!can("quotations.send")) redirect(`/quotations/${String(form.get("id") ?? "")}?error=${encodeURIComponent("You do not have permission to send quotations.")}`);
  const p = sendSchema.safeParse({ id: form.get("id"), to: form.get("to") });
  const id = String(form.get("id") ?? "");
  if (!p.success) redirect(`/quotations/${id}?error=${encodeURIComponent(p.error.issues[0]?.message ?? "Invalid email")}`);
  if (!allowHeavy("pdf", user.id)) redirect(`/quotations/${id}?error=${encodeURIComponent(HEAVY_MESSAGE)}`);
  const r = await quotationPdf(db, organization.id, p.data.id);
  if (!r) redirect("/quotations");
  if (r.quotation.status !== "FINALISED") redirect(`/quotations/${id}?error=${encodeURIComponent("Only a finalised quotation can be emailed.")}`);
  try {
    await checkAndLogQuotationEmail(db, { quotationId: r.quotation.id, to: p.data.to, customerEmail: r.quotation.customer?.email ?? null, userId: user.id });
  } catch (e) {
    if (e instanceof EmailLimitError) redirect(`/quotations/${id}?error=${encodeURIComponent(e.message)}`);
    throw e;
  }
  await sendEmail({
    to: p.data.to,
    replyTo: user.email ?? undefined,
    subject: `Quotation ${quotationName(r.quotation)} from ${r.unitName}`,
    text: `Hello,\n\nPlease find attached quotation ${quotationName(r.quotation)} from ${r.unitName}.\nTotal: Rs. ${Number(r.quotation.total).toFixed(2)}\n\nThank you,\n${r.unitName}`,
    attachments: [{ filename: r.file, content: r.pdf, contentType: "application/pdf" }],
  });
  redirect(`/quotations/${id}?sent=1`);
}
