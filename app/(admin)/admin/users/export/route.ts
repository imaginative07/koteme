import { requireSuperadmin } from "@/lib/auth/session";
import { exportUsers } from "@/modules/admin/users-list";

/** Superadmin only: the Users list (current tab + search, every page) as a CSV that Excel opens. */
export async function GET(request: Request) {
  // First line: a route handler does not get the (admin) layout's guard.
  const admin = await requireSuperadmin();
  const params = new URL(request.url).searchParams;
  const show = params.get("show") ?? undefined;
  const q = (params.get("q") ?? "").trim().slice(0, 80);
  const { csv, count, truncated } = await exportUsers(show, q);
  console.info(`[admin-audit] users.export by=${admin.id} rows=${count}${truncated ? " truncated" : ""} show=${show ?? "all"}`);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="koteme-users-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
