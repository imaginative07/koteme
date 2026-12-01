import { requireTenantWith } from "@/lib/auth/session";
import { customersCsv, listCustomers } from "@/modules/customers/service";

/** Owner-only CSV export of the unit's customers. */
export async function GET() {
  const { db, organization, can } = await requireTenantWith();
  if (!can("customers.export")) return new Response("You do not have permission to export customers.", { status: 403 });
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
