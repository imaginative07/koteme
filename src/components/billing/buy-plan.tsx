"use client";

import Script from "next/script";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmPaymentAction, quoteAction, startPurchaseAction } from "../../../app/(app)/billing/actions";

type RazorpayResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayInstance = { open(): void; on(event: string, cb: (r: { error?: { description?: string } }) => void): void };
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

/** Razorpay Standard Checkout. Loaded only on the billing page. */
export function CheckoutScript() {
  return <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />;
}

export function BuyPlan({ planId, planName, unitName }: { planId: string; planName: string; unitName: string }) {
  const router = useRouter();
  const [coupon, setCoupon] = useState("");
  const [msg, setMsg] = useState<{ kind: "error" | "ok" | "info"; text: string } | null>(null);
  const [pending, start] = useTransition();

  function checkCoupon() {
    start(async () => {
      const q = await quoteAction(planId, coupon);
      if ("error" in q) setMsg({ kind: "error", text: q.error });
      else setMsg({ kind: "info", text: `Discount ₹${q.discount} · GST ₹${q.gst} · You pay ₹${q.total}` });
    });
  }

  function buy() {
    setMsg(null);
    start(async () => {
      if (!window.Razorpay) {
        setMsg({ kind: "error", text: "The payment window could not load. Check your connection and try again." });
        return;
      }
      const s = await startPurchaseAction(planId, coupon);
      if ("error" in s) {
        setMsg({ kind: "error", text: s.error });
        return;
      }
      const rz = new window.Razorpay({
        key: s.keyId,
        order_id: s.orderId,
        amount: s.amountPaise,
        currency: "INR",
        name: "Koteme",
        description: `${planName} plan — ${unitName}`,
        handler: (resp: RazorpayResponse) => {
          setMsg({ kind: "info", text: "Confirming your payment…" });
          start(async () => {
            const c = await confirmPaymentAction(resp);
            setMsg("error" in c ? { kind: "error", text: c.error } : { kind: "ok", text: c.message });
            router.refresh();
          });
        },
        modal: { ondismiss: () => setMsg({ kind: "info", text: "Payment window closed. You were not charged unless you completed the payment." }) },
      });
      rz.on("payment.failed", (r) => setMsg({ kind: "error", text: r.error?.description ?? "The payment failed. You can try again." }));
      rz.open();
    });
  }

  return (
    <div className="mt-4 space-y-2">
      <div className="flex gap-2">
        <input value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="Coupon code (optional)" maxLength={20} className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase" />
        <button type="button" onClick={checkCoupon} disabled={pending || !coupon.trim()} className="rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50">Apply</button>
      </div>
      <button type="button" onClick={buy} disabled={pending} className="w-full rounded-md bg-neutral-900 px-4 py-2.5 text-sm text-white disabled:opacity-60">
        {pending ? "Please wait…" : `Buy ${planName}`}
      </button>
      {msg && (
        <p role={msg.kind === "error" ? "alert" : "status"} className={`rounded-md px-3 py-2 text-sm ${msg.kind === "error" ? "bg-red-50 text-red-700" : msg.kind === "ok" ? "bg-green-50 text-green-800" : "bg-neutral-100 text-neutral-700"}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
