"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { bulkJobsAction } from "../../../app/(app)/customers/actions";
import type { BulkOutcome } from "@/modules/jobs/bulk";

export type JobRow = { id: string; title: string; subtitle: string; status: string; statusLabel: string; tone: string; due: string | null };
type Props = { customerId: string; jobs: JobRow[]; canPay: boolean; canEdit: boolean; canDelete: boolean };

const METHODS: [string, string][] = [["cash", "Cash"], ["upi", "UPI"], ["bank", "Bank transfer"], ["cheque", "Cheque"], ["other", "Other"]];

/** The customer's jobs with tick boxes and a bar of actions for the ticked ones. Everything is re-checked on the server. */
export function CustomerJobs({ customerId, jobs, canPay, canEdit, canDelete }: Props) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [method, setMethod] = useState("cash");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const busy = useRef(false); // set at once on click: `pending` only updates after a render, so two fast clicks could both fire
  const [result, setResult] = useState<{ error?: string; outcomes?: BulkOutcome[]; label?: string } | null>(null);
  const any = canPay || canEdit || canDelete;
  // After a refresh the shown jobs can change (a deleted job disappears): only ticks that still exist count.
  const ids = useMemo(() => [...picked].filter((id) => jobs.some((j) => j.id === id)), [picked, jobs]);
  const allPicked = jobs.length > 0 && ids.length === jobs.length;

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = (label: string, input: Parameters<typeof bulkJobsAction>[0]) => {
    if (busy.current) return;
    busy.current = true;
    start(async () => {
      try {
        const r = await bulkJobsAction(input);
        setConfirmDelete(false);
        if ("error" in r) return setResult({ error: r.error, label });
        setResult({ outcomes: r.outcomes, label });
        setPicked(new Set());
        router.refresh();
      } catch {
        setResult({ error: "Something went wrong. Check the jobs, then try again.", label });
      } finally {
        busy.current = false;
      }
    });
  };
  const status = (s: "PENDING" | "COMPLETED" | "DELIVERED", label: string) =>
    run(`Marked ${label}`, { customerId, ids, op: "status", status: s });

  return (
    <div>
      {any && jobs.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-100 bg-neutral-50 px-4 py-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(jobs.map((j) => j.id)))} aria-label="Select all jobs shown" />
            <span className="text-neutral-600">{ids.length > 0 ? `${ids.length} selected` : "Select"}</span>
          </label>
          {ids.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {canPay && (
                <span className="flex items-center gap-1">
                  <select className="rounded-md border border-neutral-300 bg-white px-2 py-1" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Payment method">
                    {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <button type="button" disabled={pending} className="rounded-md border border-green-700 bg-white px-3 py-1 text-green-800 hover:bg-green-50 disabled:opacity-50" onClick={() => run("Marked as paid", { customerId, ids, op: "paid", method })}>Mark as paid</button>
                </span>
              )}
              {canEdit && (
                <>
                  <button type="button" disabled={pending} className="rounded-md border border-neutral-300 bg-white px-3 py-1 hover:bg-neutral-100 disabled:opacity-50" onClick={() => status("PENDING", "pending")}>Pending</button>
                  <button type="button" disabled={pending} className="rounded-md border border-neutral-300 bg-white px-3 py-1 hover:bg-neutral-100 disabled:opacity-50" onClick={() => status("COMPLETED", "completed")}>Completed</button>
                  <button type="button" disabled={pending} className="rounded-md border border-neutral-300 bg-white px-3 py-1 hover:bg-neutral-100 disabled:opacity-50" onClick={() => status("DELIVERED", "delivered")}>Delivered</button>
                </>
              )}
              {canDelete && !confirmDelete && (
                <button type="button" disabled={pending} className="rounded-md px-3 py-1 text-red-700 underline disabled:opacity-50" onClick={() => setConfirmDelete(true)}>Delete</button>
              )}
              {canDelete && confirmDelete && (
                <span role="alertdialog" aria-label="Confirm delete" className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 px-2 py-1">
                  <span className="text-red-900">Delete {ids.length} job{ids.length === 1 ? "" : "s"}?</span>
                  <button type="button" disabled={pending} className="rounded-md bg-red-700 px-3 py-1 font-medium text-white disabled:opacity-50" onClick={() => run("Deleted", { customerId, ids, op: "delete" })}>Yes, delete</button>
                  <button type="button" className="rounded-md border border-neutral-300 bg-white px-3 py-1" onClick={() => setConfirmDelete(false)}>Cancel</button>
                </span>
              )}
              {canEdit && <span className="text-xs text-neutral-500">Status changes do not message the customer.</span>}
            </div>
          )}
        </div>
      )}
      {result && <Result result={result} onClose={() => setResult(null)} />}
      <ul className="divide-y divide-neutral-100">
        {jobs.map((j) => (
          <li key={j.id} className="flex items-center gap-3 px-4 hover:bg-neutral-50">
            {any && <input type="checkbox" checked={picked.has(j.id)} onChange={() => toggle(j.id)} aria-label={`Select ${j.title}`} />}
            <Link href={`/jobs/${j.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2.5">
              <span className="min-w-0 text-sm">
                <span className="block truncate font-medium">{j.title}</span>
                <span className="text-xs text-neutral-500">{j.subtitle}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1 text-sm">
                <span className={`rounded px-1.5 py-0.5 text-xs ${j.tone}`}>{j.statusLabel}</span>
                {j.due && <span className="text-xs text-red-700">due {j.due}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Result({ result, onClose }: { result: { error?: string; outcomes?: BulkOutcome[]; label?: string }; onClose: () => void }) {
  if (result.error) {
    return <p role="alert" className="flex items-start justify-between gap-3 border-b border-red-100 bg-red-50 px-4 py-2 text-sm text-red-800"><span>{result.error}</span><button type="button" onClick={onClose} className="underline">Close</button></p>;
  }
  const o = result.outcomes ?? [];
  const done = o.filter((x) => x.outcome === "done").length;
  const rest = o.filter((x) => x.outcome !== "done");
  return (
    <div role="status" className={`border-b px-4 py-2 text-sm ${rest.length ? "border-amber-100 bg-amber-50 text-amber-900" : "border-green-100 bg-green-50 text-green-900"}`}>
      <div className="flex items-start justify-between gap-3">
        <span>{result.label}: {done} job{done === 1 ? "" : "s"}{rest.length ? `, ${rest.length} not changed` : ""}.</span>
        <button type="button" onClick={onClose} className="underline">Close</button>
      </div>
      {rest.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{rest.map((x) => <li key={x.id}>{x.title}: {x.reason}</li>)}</ul>}
    </div>
  );
}
