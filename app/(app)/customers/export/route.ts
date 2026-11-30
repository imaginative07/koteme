import { requireTenant } from "@/lib/auth/session";
import { customersCsv, listCustomers } from "@/modules/customers/service";

/** Owner-only CSV export of the unit's customers. */
export async function GET() {
  const { db, role, organization } = await requireTenant();
  if (role !== "OWNER") return new Response("Only the unit owner can export customers.", { status: 403 });
  const csv = customersCsv(await listCustomers(db));
  const name = organization.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 40) || "customers";
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-customers.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
