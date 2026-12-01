import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";
import { tenantDb } from "@/lib/tenancy/tenant-db";
import { quotationPdf } from "@/modules/quotations/document";
import { resolveShare } from "@/modules/quotations/share";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** HEAD (link scanners): no PDF render, no view. */
export async function HEAD() {
  return new Response(null, { status: 200, headers: { ...NO_STORE, "Content-Type": "application/pdf" } });
}

/**
 * Public PDF for a valid share link (no login). Views are counted on the page only. Best-effort limit keyed
 * on IP + link (behind a proxy without CLIENT_IP_HEADER everyone is "local", so one link cannot block others).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // Resolve first (format check + one indexed lookup), then limit per IP + link: unknown tokens
  // never create rate-limit entries, and a new random token cannot reset the limit.
  const s = await resolveShare(token);
  if (s.state === "ok" && s.share && !rateLimit(`share-pdf:${await clientIp()}:${s.share.id}`, 60, 60 * 60 * 1000)) {
    return new Response("Too many requests. Try again later.", { status: 429, headers: NO_STORE });
  }
  const r = s.state === "ok" && s.share && s.quotation ? await quotationPdf(tenantDb(s.share.organizationId), s.share.organizationId, s.quotation.id) : null;
  if (!r || !s.share) return new Response("This link is no longer available. Ask the printer for a new one.", { status: 404, headers: NO_STORE });
  return new Response(new Uint8Array(r.pdf), { headers: { ...NO_STORE, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${r.file}"` } });
}
