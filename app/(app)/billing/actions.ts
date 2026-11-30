"use server";

import { revalidatePath } from "next/cache";
import { requireTenant } from "@/lib/auth/session";
import { rateLimit } from "@/lib/rate-limit";
import { CreditError } from "@/modules/billing/credits";
import { razorpayFromEnv } from "@/modules/billing/razorpay";
import { BillingError, confirmPayment, quotePlan, startPurchase } from "@/modules/billing/service";

async function owner() {
  const { user, organization, role } = await requireTenant();
  return { userId: user.id, organizationId: organization.id, role };
}
function known(e: unknown): string | null {
  return e instanceof BillingError || e instanceof CreditError ? e.message : null;
}

export type QuoteResult = { error: string } | { base: string; discount: string; gst: string; total: string };
export type StartResult = { error: string } | { orderId: string; amountPaise: number; keyId: string };
export type ConfirmResult = { error: string } | { ok: true; message: string };

/** Price preview with an optional coupon (server-computed; nothing is stored). */
export async function quoteAction(planId: string, couponCode: string): Promise<QuoteResult> {
  const o = await owner();
  if (!rateLimit(`billing-quote:${o.organizationId}`, 30, 10 * 60 * 1000)) return { error: "Too many tries. Please wait a few minutes." };
  try {
    const { price } = await quotePlan(o.organizationId, String(planId), String(couponCode ?? ""));
    return { base: price.base.toFixed(2), discount: price.discount.toFixed(2), gst: price.gst.toFixed(2), total: price.total.toFixed(2) };
  } catch (e) {
    const m = known(e);
    if (m) return { error: m };
    throw e;
  }
}

export async function startPurchaseAction(planId: string, couponCode: string): Promise<StartResult> {
  const o = await owner();
  if (!rateLimit(`billing-start:${o.organizationId}`, 10, 10 * 60 * 1000)) return { error: "Too many tries. Please wait a few minutes." };
  try {
    const s = await startPurchase(o, { planId: String(planId), couponCode: String(couponCode ?? "") || null }, razorpayFromEnv());
    return { orderId: s.orderId, amountPaise: s.amountPaise, keyId: s.keyId };
  } catch (e) {
    const m = known(e);
    if (m) return { error: m };
    throw e;
  }
}

export async function confirmPaymentAction(input: { razorpay_order_id?: string; razorpay_payment_id?: string; razorpay_signature?: string }): Promise<ConfirmResult> {
  const o = await owner();
  let r: Awaited<ReturnType<typeof confirmPayment>>;
  try {
    r = await confirmPayment(o, { orderId: input?.razorpay_order_id, paymentId: input?.razorpay_payment_id, signature: input?.razorpay_signature }, razorpayFromEnv());
  } catch (e) {
    const m = known(e);
    if (m) return { error: `${m} If money was taken, your plan will switch on automatically within a few minutes.` };
    throw e;
  }
  revalidatePath("/billing");
  revalidatePath("/dashboard");
  if (r.activated) return { ok: true, message: "Payment received. Your plan is active." };
  if (r.reason === "already-active") return { ok: true, message: "Payment received. Your plan is active." };
  if (r.reason === "duplicate-payment") return { ok: true, message: "This purchase was already paid. The extra payment has been flagged and will be refunded." };
  return { error: "The amount paid did not match this purchase. Our team has been notified and will refund or fix it." };
}
