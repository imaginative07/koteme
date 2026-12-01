import { importTemplate } from "@/modules/inventory/import-export";

/** Example CSV with the import columns (no unit data, so no auth needed beyond the app layout). */
export async function GET() {
  return new Response(importTemplate(), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="koteme-items-template.csv"', "Cache-Control": "no-store" },
  });
}
