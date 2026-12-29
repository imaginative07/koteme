import type { jobCardQuotation } from "@/modules/jobs/job-card";

/** What to make, from the job's quotation. No prices: staff who may not see money see this too. */
export function ProductionDetails({ quotation: { name, warning, production } }: { quotation: NonNullable<Awaited<ReturnType<typeof jobCardQuotation>>> }) {
  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-5">
      <h2 className="font-medium">Production details</h2>
      <p className="mt-1 text-sm text-neutral-500">From quotation {name}</p>
      {warning && <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{warning}</p>}
      {production.parts.map((p, i) => (
        <div key={i} className="mt-5">
          <h3 className="text-sm font-semibold">{p.title}{p.quantity ? ` · ${p.quantity.toLocaleString("en-IN")} pcs` : ""}</h3>
          <dl className="mt-2 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {p.rows.map((r, k) => <div key={k}><dt className="text-neutral-500">{r.label}</dt><dd className="break-words font-medium">{r.value}</dd></div>)}
          </dl>
        </div>
      ))}
      {production.extras.length > 0 && (
        <div className="mt-5 text-sm">
          <h3 className="font-semibold">Also on the quotation</h3>
          <ul className="mt-1 list-disc pl-5">{production.extras.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </div>
      )}
    </section>
  );
}
