import { requireTenantWith } from "@/lib/auth/session";
import { jobCardForJob } from "@/modules/jobs/job-card";
import { jobCardResponse } from "@/modules/jobs/job-card-response";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, organization, user, can } = await requireTenantWith();
  if (!can("jobs.view")) return new Response("You do not have permission to see jobs.", { status: 403 });
  return jobCardResponse(user.id, id, () => jobCardForJob(db, organization.id, id));
}
