import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Razorpay connector. Real calls use the REST API with Basic auth (key_id:key_secret).
 * Signatures (Razorpay docs): checkout = HMAC_SHA256(order_id + "|" + payment_id, key_secret);
 * webhook = HMAC_SHA256(raw request body, webhook_secret) in header X-Razorpay-Signature.
 */
export type RzOrder = { id: string; amount: number; currency: string; receipt: string; status: string };
export type RzPayment = { id: string; order_id: string; amount: number; currency: string; status: string };

export interface PaymentProvider {
  keyId(): string;
  createOrder(args: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<RzOrder>;
  fetchPayment(paymentId: string): Promise<RzPayment>;
  capturePayment(paymentId: string, amountPaise: number): Promise<RzPayment>;
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean;
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
}

export class ProviderError extends Error {}

function safeEqualHex(expectedHex: string, given: string): boolean {
  const a = Buffer.from(expectedHex, "utf8");
  const b = Buffer.from(String(given ?? ""), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function hmacHex(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

export function razorpayFromEnv(): PaymentProvider {
  const keyId = process.env.RAZORPAY_KEY_ID ?? "";
  const keySecret = process.env.RAZORPAY_KEY_SECRET ?? "";
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET ?? "";
  const configured = () => {
    if (!keyId || !keySecret) throw new ProviderError("Payments are not configured yet.");
  };
  const auth = () => "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    configured();
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: { Authorization: auth(), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new ProviderError(`Payment provider error (${res.status})`);
    return (await res.json()) as T;
  }
  return {
    keyId: () => (configured(), keyId),
    createOrder: ({ amountPaise, receipt, notes }) => call<RzOrder>("POST", "/orders", { amount: amountPaise, currency: "INR", receipt, notes }),
    fetchPayment: (id) => {
      if (!/^pay_[A-Za-z0-9]{6,40}$/.test(id)) throw new ProviderError("Invalid payment id");
      return call<RzPayment>("GET", `/payments/${id}`);
    },
    capturePayment: (id, amountPaise) => {
      if (!/^pay_[A-Za-z0-9]{6,40}$/.test(id)) throw new ProviderError("Invalid payment id");
      return call<RzPayment>("POST", `/payments/${id}/capture`, { amount: amountPaise, currency: "INR" });
    },
    verifyCheckoutSignature: (orderId, paymentId, signature) => !!keySecret && safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature),
    verifyWebhookSignature: (rawBody, signature) => !!webhookSecret && safeEqualHex(hmacHex(webhookSecret, rawBody), signature),
  };
}
