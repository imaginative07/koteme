import { hmacHex, type PaymentProvider, type RzOrder, type RzPayment } from "@/modules/billing/razorpay";

/** In-memory Razorpay stand-in using the real signature construction. */
export function fakeProvider() {
  const KEY_SECRET = "test_key_secret";
  const WEBHOOK_SECRET = "test_webhook_secret";
  const orders = new Map<string, RzOrder>();
  const payments = new Map<string, RzPayment>();
  let n = 0;
  const provider: PaymentProvider = {
    keyId: () => "rzp_test_fake",
    async createOrder({ amountPaise, receipt }) {
      const o = { id: `order_fake${++n}xx`, amount: amountPaise, currency: "INR", receipt, status: "created" };
      orders.set(o.id, o);
      return o;
    },
    async fetchPayment(id) {
      const p = payments.get(id);
      if (!p) throw new Error("no such payment");
      return { ...p };
    },
    async capturePayment(id, amount) {
      const p = payments.get(id)!;
      if (p.amount !== amount) throw new Error("capture amount mismatch");
      p.status = "captured";
      return { ...p };
    },
    verifyCheckoutSignature: (o, p, sig) => hmacHex(KEY_SECRET, `${o}|${p}`) === sig,
    verifyWebhookSignature: (body, sig) => hmacHex(WEBHOOK_SECRET, body) === sig,
  };
  return {
    provider,
    /** Customer pays an order; returns what Checkout would hand the browser. */
    pay(orderId: string, opts: { amount?: number; status?: string } = {}) {
      const o = orders.get(orderId)!;
      const id = `pay_fake${++n}xx`;
      payments.set(id, { id, order_id: orderId, amount: opts.amount ?? o.amount, currency: "INR", status: opts.status ?? "captured" });
      return { orderId, paymentId: id, signature: hmacHex(KEY_SECRET, `${orderId}|${id}`) };
    },
    webhook(paymentId: string, event = "payment.captured") {
      const body = JSON.stringify({ event, payload: { payment: { entity: payments.get(paymentId) } } });
      return { body, signature: hmacHex(WEBHOOK_SECRET, body) };
    },
  };
}
