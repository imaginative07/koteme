import { headers } from "next/headers";

/** No proxy setting (local development) or no usable header: every visitor looks the same. */
export const isSharedIp = (ip: string) => ip === "local" || ip === "unknown";

/**
 * Best-effort client IP for rate limits. Only trusts a header the host is configured for
 * (CLIENT_IP_HEADER, or TRUSTED_PROXY_HOPS entries from the right of X-Forwarded-For);
 * otherwise everyone shares the "local" bucket.
 */
export function ipFromHeaders(h: Pick<Headers, "get">): string {
  const trustedHeader = process.env.CLIENT_IP_HEADER;
  if (trustedHeader) return h.get(trustedHeader)?.trim() || "unknown";
  const hops = Number(process.env.TRUSTED_PROXY_HOPS ?? 0);
  if (hops > 0) {
    const chain = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return chain[chain.length - hops] ?? "unknown";
  }
  return "local";
}

export async function clientIp(): Promise<string> {
  return ipFromHeaders(await headers());
}
