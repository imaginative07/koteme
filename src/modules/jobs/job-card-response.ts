import { HEAVY_MESSAGE, allowHeavy } from "@/lib/heavy-limits";
import { JobCardError } from "./job-card";

const noStore = { "Cache-Control": "private, no-store" };

/** The two job card routes answer the same way; the caller has already checked the permission. */
export async function jobCardResponse(userId: string, id: string, build: () => Promise<{ pdf: Buffer; file: string } | null>) {
  if (!allowHeavy("pdf", userId)) return new Response(HEAVY_MESSAGE, { status: 429, headers: noStore });
  try {
    const r = await build();
    if (!r) return new Response("Not found", { status: 404, headers: noStore });
    return new Response(new Uint8Array(r.pdf), {
      headers: { ...noStore, "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${r.file}"`, "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    if (error instanceof JobCardError) return new Response(error.message, { status: 422, headers: noStore });
    console.error(`[job-card] ${id} failed:`, error);
    const tag = (error as { code?: string })?.code ?? (error as Error)?.name ?? "Error";
    return new Response(`The job card could not be created (${tag}). Please try again; if it keeps failing, contact support.`, { status: 500, headers: noStore });
  }
}
