import { requireTenantWith } from "@/lib/auth/session";
import { HEAVY_MESSAGE, allowHeavy } from "@/lib/heavy-limits";
import { InvoiceError, jobInvoicePdf } from "@/modules/jobs/invoice";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, organization, user, can } = await requireTenantWith();
  // The invoice prints amounts and payments, so it needs the same permission as seeing them on the job.
  if (!can("jobs.view") || !can("jobs.money")) return new Response("You do not have permission to create invoices.", { status: 403 });
  if (!allowHeavy("pdf", user.id)) return new Response(HEAVY_MESSAGE, { status: 429, headers: { "Cache-Control": "private, no-store" } });
  let r;
  try {
    r = await jobInvoicePdf(db, organization.id, id);
  } catch (error) {
    if (error instanceof InvoiceError) return new Response(error.message, { status: 422, headers: { "Cache-Control": "private, no-store" } });
    console.error(`[job-invoice] ${id} failed:`, error);
    const tag = (error as { code?: string })?.code ?? (error as Error)?.name ?? "Error";
    return new Response(`The invoice could not be created (${tag}). Please try again; if it keeps failing, contact support.`, { status: 500, headers: { "Cache-Control": "private, no-store" } });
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
