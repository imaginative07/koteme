import { requireTenantWith } from "@/lib/auth/session";
import { jobCardForQuotation } from "@/modules/jobs/job-card";
import { jobCardResponse } from "@/modules/jobs/job-card-response";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, organization, user, can } = await requireTenantWith();
  if (!can("quotations.view")) return new Response("You do not have permission to see quotations.", { status: 403 });
  return jobCardResponse(user.id, id, () => jobCardForQuotation(db, organization.id, id));
}
