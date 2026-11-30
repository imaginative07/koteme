import type { Metadata } from "next";
import { headers } from "next/headers";
import { isPreviewBot, recordShareView, resolveShare, type ShareState } from "@/modules/quotations/share";

// No customer details, no prices in link previews, never indexed or cached.
export const metadata: Metadata = { title: "Quotation", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

const MESSAGE: Record<Exclude<ShareState, "ok">, string> = {
  "not-found": "This link is not valid.",
  expired: "This link has expired.",
  off: "This link was switched off by the printer.",
  updated: "This quotation has been updated since this link was sent.",
  cancelled: "This quotation was withdrawn.",
  unavailable: "This quotation is not available.",
};

const day = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : "");

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await resolveShare(token);
  const h = await headers();
  if (r.state === "ok" && r.share && !isPreviewBot(h.get("user-agent")) && !/prefetch|prerender/i.test(`${h.get("purpose") ?? ""} ${h.get("sec-purpose") ?? ""} ${h.get("next-router-prefetch") ?? ""}`)) await recordShareView(r.share.id);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-sm">
        {r.state === "ok" && r.unit?.hasLogo && (
          // eslint-disable-next-line @next/next/no-img-element -- token-scoped logo route, tiny image
          <img src={`/s/${token}/logo`} alt="" className="mx-auto mb-3 max-h-16 w-auto" />
        )}
        {r.unit && <p className="text-lg font-semibold">{r.unit.name}</p>}
        {r.unit?.city && <p className="text-sm text-neutral-500">{r.unit.city}</p>}
        {r.state === "ok" && r.quotation ? (
          <>
            <p className="mt-6 text-sm text-neutral-500">Quotation {r.quotation.number}{r.quotation.date ? ` · ${day(r.quotation.date)}` : ""}</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">₹{r.quotation.total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
            <a href={`/s/${token}/pdf`} className="mt-6 inline-block w-full rounded-lg bg-neutral-900 px-4 py-3 text-white">View / download PDF</a>
            <p className="mt-3 text-xs text-neutral-500">Link valid until {day(r.share!.expiresAt)}.</p>
          </>
        ) : (
          <p className="mt-6 text-neutral-700">{MESSAGE[r.state as Exclude<ShareState, "ok">]}{r.unit ? ` Please contact ${r.unit.name}${r.unit.phone ? ` on ${r.unit.phone}` : ""} for the latest quotation.` : ""}</p>
        )}
        {r.state === "ok" && r.unit?.phone && <p className="mt-4 text-sm text-neutral-600">Questions? Call <a href={`tel:${r.unit.phone}`} className="underline">{r.unit.phone}</a></p>}
      </div>
      <p className="mt-4 text-center text-xs text-neutral-400">Sent with Koteme</p>
    </main>
  );
}
