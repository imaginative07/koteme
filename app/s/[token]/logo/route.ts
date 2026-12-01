import { getLogo } from "@/modules/settings/logo";
import { resolveShare } from "@/modules/quotations/share";

/** The sending unit's logo for its share page (only while the link resolves to an active unit). */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await resolveShare(token);
  if (r.state !== "ok" || !r.share || !r.unit?.hasLogo) return new Response(null, { status: 404 });
  const logo = await getLogo(r.share.organizationId);
  if (!logo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(logo.data), {
    headers: { "Content-Type": logo.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'", "Referrer-Policy": "no-referrer" },
  });
}
