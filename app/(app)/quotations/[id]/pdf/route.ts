import { requireTenantWith } from "@/lib/auth/session";
import { quotationPdf } from "@/modules/quotations/document";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, organization, can } = await requireTenantWith();
  if (!can("quotations.view")) return new Response("You do not have permission to see quotations.", { status: 403 });
  const r = await quotationPdf(db, organization.id, id);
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
