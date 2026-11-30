import { handleWebhook } from "@/modules/billing/service";
import { razorpayFromEnv } from "@/modules/billing/razorpay";

/**
 * Razorpay webhook (events payment.captured / order.paid). The signature is checked over the RAW
 * body, so read it as text before anything parses it. 2xx = done (Razorpay stops retrying);
 * 5xx on unexpected errors so Razorpay retries later. Activation is idempotent.
 */
const MAX_BODY = 256 * 1024;

export async function POST(request: Request) {
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return new Response("Too large", { status: 413 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  try {
    const r = await handleWebhook(raw, signature, razorpayFromEnv());
    if (!r.ok && r.reason === "bad-signature") return new Response("Invalid signature", { status: 401 });
    if (!r.ok) return new Response(r.reason, { status: 400 });
    return Response.json({ ok: true, result: r.reason });
  } catch (e) {
    console.error("[razorpay-webhook]", e instanceof Error ? e.message : e);
    return new Response("Error", { status: 500 });
  }
}
