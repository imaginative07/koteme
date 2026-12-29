import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { listsForOrg } from "@/modules/pricing/lists";
import { builderOptions } from "@/modules/quotations/options";
import { unitPrice } from "@/modules/quotations/extra-rows";
import { previewFinalise, type QuotationDoc } from "@/modules/quotations/service";
import { quotationName } from "@/modules/quotations/name";
import { QuoteBuilder } from "@/components/quotations/builder";
import { cancelAction, deleteDraftAction, duplicateAction, emailQuotationAction } from "../actions";
import { autoSendAction, prepareWhatsAppAction, revokeShareAction } from "../share-actions";
import { SendPanel } from "@/components/quotations/send-panel";
import { listShareLinks } from "@/modules/quotations/share";
import { customerWhatsApp, ultraMsgFromEnv } from "@/lib/notify/whatsapp";

/** The server enforces the 24 h window again on cancel; this only decides whether to show the button. */
function withinCancelWindow(finalisedAt: Date | null): boolean {
  return !!finalisedAt && new Date().getTime() - finalisedAt.getTime() < 24 * 3600 * 1000;
}

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function QuotationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; sent?: string; check?: string; edit?: string }> }) {
  const { id } = await params;
  const { error, sent, check, edit } = await searchParams;
  const { db, organization, role, user, permissions, can } = await requirePermission("quotations.view");
  const q = await db.quotation.findFirst({ where: { id }, include: { customer: { select: { companyName: true, email: true, contactPerson: true, whatsapp: true, mobile: true } } } });
  if (!q) notFound();
  const doc = q.itemsJson as unknown as QuotationDoc;
  const hidden = (
    <>
      <input type="hidden" name="id" value={q.id} />
      <input type="hidden" name="revision" value={q.revision} />
      <input type="hidden" name="version" value={q.version} />
    </>
  );
  const canCancel = q.status === "FINALISED" && can("quotations.cancel") && withinCancelWindow(q.finalisedAt);
  const canEdit = can("quotations.edit");
  const canSend = can("quotations.send");
  // Editing a finalised quotation: only the form knows about the changes until Finalise replaces this version.
  const canRevise = q.status === "FINALISED" && canEdit && can("quotations.finalise");
  const revising = canRevise && edit === "1";
  const showSend = q.status === "FINALISED" && !!q.number && canSend && !revising;

  return (
    <main>
      <Link href="/quotations" className="text-sm underline">← Quotations</Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{q.number ? quotationName(q) : "Draft quotation"}</h1>
        <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">{revising ? "editing" : q.status.toLowerCase()}</span>
        <span className="text-sm text-neutral-600">{q.customer?.companyName ?? "No customer yet"}</span>
      </div>
      {error && <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {sent && <p role="status" className="mt-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Quotation emailed.</p>}
      {/* The send panel has its own Open PDF button; a draft being edited has none. */}
      {!showSend && !revising && (q.status !== "DRAFT" || !canEdit) && (
        <p className="mt-3">
          {/* PDF route handler: plain link (new tab, no client navigation) is intended */}
          <a href={`/quotations/${q.id}/pdf`} target="_blank" rel="noopener" className="inline-block rounded-md border bg-white px-4 py-2 text-sm font-medium">Open PDF</a>
        </p>
      )}

      {revising && (
        <p className="mt-4 rounded-md bg-neutral-100 px-3 py-2 text-sm text-neutral-700">
          Nothing changes until you press Finalise. It then replaces this version as Rev {q.revision + 1}, and links already sent stop showing the quotation, so send the new one.{" "}
          <Link href={`/quotations/${q.id}`} className="underline">Stop editing</Link>
        </p>
      )}

      {showSend && (
        <SendPanel
          quotationId={q.id}
          number={quotationName(q)}
          customer={q.customer?.contactPerson || q.customer?.companyName || null}
          hasNumber={customerWhatsApp(q.customer) !== null}
          autoAvailable={ultraMsgFromEnv().configured()}
          prepare={prepareWhatsAppAction}
          auto={autoSendAction}
        />
      )}
      {q.status !== "DRAFT" && !revising && canSend && <ShareLinks quotationId={q.id} organizationId={organization.id} userId={user.id} />}

      {q.status === "DRAFT" && !canEdit ? (
        <p className="mt-6 rounded-md bg-neutral-100 px-3 py-2 text-sm text-neutral-700">This quotation is a draft. You do not have permission to edit quotations.</p>
      ) : q.status === "DRAFT" || revising ? (
        <>
          <div className="mt-6">
            <QuoteBuilder
              id={q.id}
              revising={revising}
              revision={q.revision}
              version={q.version}
              options={builderOptions(await listsForOrg(organization.id))}
              customers={await db.customer.findMany({ where: { deletedAt: null }, select: { id: true, companyName: true }, orderBy: { companyName: "asc" } })}
              customerLocked={revising || !!q.firstFinalisedAt}
              canAddCustomer={can("customers.edit")}
              finaliseCost={can("quotations.finalise") ? await previewFinalise({ userId: user.id, organizationId: organization.id, role, permissions }, q.id) : null}
              showMissing={check === "1"}
              initial={{
                customerId: q.customerId,
                items: doc.items.map((i) => ({ title: i.title, customerText: i.customerText, parts: i.parts.map((p) => ({ label: p.label, spec: p.spec as Record<string, unknown> })) })),
                quotes: doc.items.map((i) => i.parts.map((p) => p.result ?? null)),
                notes: doc.notes,
                gstPercent: doc.gstPercent,
                extraRows: doc.extraRows,
              }}
            />
          </div>
          {!revising && !q.firstFinalisedAt && canEdit && (
            <form action={deleteDraftAction} className="mt-6">{hidden}<button className="text-sm text-red-700 underline">Delete draft</button></form>
          )}
        </>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-3">
            {canRevise && <Link href={`/quotations/${q.id}?edit=1`} className="rounded-md border px-3 py-1.5 text-sm">Edit</Link>}
            {canEdit && <form action={duplicateAction}>{hidden}<button className="rounded-md border px-3 py-1.5 text-sm">Duplicate as new</button></form>}
            {q.status === "FINALISED" && <a href={`/quotations/${q.id}/job-card`} target="_blank" rel="noopener" className="rounded-md border px-3 py-1.5 text-sm">Job card</a>}
            {q.status === "FINALISED" && can("jobs.edit") && <Link href={`/jobs/new?quotationId=${q.id}`} className="rounded-md border px-3 py-1.5 text-sm">Create job</Link>}
            {q.status === "FINALISED" && canSend && (
              <form action={emailQuotationAction} className="flex gap-2">
                <input type="hidden" name="id" value={q.id} />
                <input name="to" type="email" required defaultValue={q.customer?.email ?? ""} placeholder="customer@email" className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm" />
                <button className="rounded-md border px-3 py-1.5 text-sm">Email PDF</button>
              </form>
            )}
            {canCancel && (
              <form action={cancelAction} className="flex items-center gap-2">{hidden}<button className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700">Cancel (refund credit)</button>
                <span className="text-xs text-neutral-500">Its WhatsApp links stop working; a PDF already sent stays in the customer&apos;s chat.</span>
              </form>
            )}
          </div>
          <div className="mt-6 space-y-4">
            {doc.items.map((item, i) => (
              <section key={i} className="rounded-lg border border-neutral-200 bg-white p-4">
                <h2 className="font-medium">{item.title}</h2>
                {item.parts.map((p, j) => (
                  <div key={j} className="mt-3">
                    <div className="text-sm font-semibold">{p.label}{p.result?.sheets.count ? ` — ${p.result.sheets.count} × ${p.result.sheets.size}` : ""}</div>
                    {p.legacyDescription && <ul className="mt-1 text-xs text-neutral-600">{p.legacyDescription.map((d, k) => <li key={k}>{d}</li>)}</ul>}
                    {p.legacyNotes?.map((n, k) => <p key={k} className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{n}</p>)}
                    {p.result && (
                      <table className="mt-1 text-sm">
                        <tbody>
                          {p.result.lines.map((l) => <tr key={l.key}><td className="pr-6">{l.label}</td><td className="text-right">{money(l.amount)}</td></tr>)}
                          {p.result.serviceCharge > 0 && <tr><td className="pr-6">Service charge</td><td className="text-right">{money(p.result.serviceCharge)}</td></tr>}
                          {p.price != null && <tr className="font-medium"><td className="pr-6">Price on quotation (rounded up)</td><td className="text-right">{money(p.price)}</td></tr>}
                        </tbody>
                      </table>
                    )}
                  </div>
                ))}
              </section>
            ))}
            {doc.extraRows && doc.extraRows.length > 0 && (
              <section className="rounded-lg border border-neutral-200 bg-white p-4">
                <h2 className="font-medium">Extra rows</h2>
                <table className="mt-2 text-sm">
                  <tbody>
                    {doc.extraRows.map((r, k) => (
                      <tr key={k}><td className="pr-6">{r.description}{r.quantity ? ` × ${r.quantity.toLocaleString("en-IN")} @ ₹${unitPrice(r).price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : ""}</td><td className="text-right">{money(r.amount)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {Number(q.taxAmount) > 0 && (
              <p className="text-sm text-neutral-600">Subtotal {money(Number(q.subtotal))} · GST {doc.gstPercent}% {money(Number(q.taxAmount))}</p>
            )}
            <p className="text-lg font-semibold">Total {money(Number(q.total))}</p>
            {doc.legacyTotal !== undefined && (
              <p className="text-sm text-neutral-600">Imported from the old app — total there: {money(doc.legacyTotal)}{Number(q.total) !== doc.legacyTotal ? " (prices here are rounded up per item, as the old printed quotation did; edits re-price with today's prices)" : ""}</p>
            )}
          </div>
        </>
      )}
    </main>
  );
}

/** Links sent for this quotation, with views and a switch-off button. */
async function ShareLinks({ quotationId, organizationId, userId }: { quotationId: string; organizationId: string; userId: string }) {
  const links = await listShareLinks({ userId, organizationId }, quotationId);
  if (!links.length) return null;
  const d = (v: Date) => v.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return (
    <details className="mt-3 rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm">
      <summary className="cursor-pointer text-neutral-700">Links sent ({links.filter((l) => l.active).length} active) — anyone with a link can open the PDF</summary>
      <ul className="mt-2 divide-y divide-neutral-100">
        {links.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>
              Sent {d(l.createdAt)} · Rev {l.revision} · {l.views} view{l.views === 1 ? "" : "s"}{l.lastViewedAt ? ` (last ${d(l.lastViewedAt)})` : ""} ·{" "}
              {l.active ? <span className="text-green-700">works until {d(l.expiresAt)}</span> : <span className="text-neutral-500">off</span>}
            </span>
            {l.active && (
              <form action={revokeShareAction}>
                <input type="hidden" name="quotationId" value={quotationId} /><input type="hidden" name="shareId" value={l.id} />
                <button className="text-xs text-red-700 underline">Switch off</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
