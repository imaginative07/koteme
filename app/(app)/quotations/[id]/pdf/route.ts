import { requireTenantWith } from "@/lib/auth/session";
import { HEAVY_MESSAGE, allowHeavy } from "@/lib/heavy-limits";
import { quotationPdf } from "@/modules/quotations/document";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, organization, user, can } = await requireTenantWith();
  if (!can("quotations.view")) return new Response("You do not have permission to see quotations.", { status: 403 });
  if (!allowHeavy("pdf", user.id)) return new Response(HEAVY_MESSAGE, { status: 429, headers: { "Cache-Control": "private, no-store" } });
  let r;
  try {
    r = await quotationPdf(db, organization.id, id);
  } catch (error) {
    // Say something readable in the tab (a bare 500 shows a blank page) and keep the details in the server log.
    console.error(`[quotation-pdf] ${id} failed:`, error);
    const tag = (error as { code?: string })?.code ?? (error as Error)?.name ?? "Error";
    return new Response(`The PDF could not be created (${tag}). Please try again; if it keeps failing, contact support.`, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!r) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(r.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${r.file}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
