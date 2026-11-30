"use client";

import { useState, useTransition } from "react";
import { updateJobStatusAction } from "../../../app/(app)/jobs/actions";

const LABELS: Record<string, string> = { PENDING: "Pending", ONGOING: "On-going", COMPLETED: "Completed", DELIVERED: "Delivered" };
const TONE: Record<string, string> = {
  PENDING: "border-amber-300 bg-amber-50 text-amber-900",
  ONGOING: "border-blue-300 bg-blue-50 text-blue-900",
  COMPLETED: "border-green-300 bg-green-50 text-green-900",
  DELIVERED: "border-neutral-300 bg-white text-neutral-700",
};

/** Saves the job's work status as soon as it is changed; reverts and explains if it fails. */
/** readOnly: member without jobs.edit — shows the status only. */
export function JobStatusSelect({ id, value, readOnly = false }: { id: string; value: string; readOnly?: boolean }) {
  const [status, setStatus] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (readOnly) return <span className={`rounded border px-2 py-1 text-xs ${TONE[status] ?? ""}`}>{LABELS[status] ?? status}</span>;
  return (
    <span className="inline-flex flex-col">
      <select
        aria-label="Work status"
        value={status}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          const prev = status;
          setStatus(next);
          setError(null);
          setNote(null);
          start(async () => {
            const r = await updateJobStatusAction(id, next);
            if (!r.ok) {
              setStatus(prev);
              setError(r.error);
            } else if (r.whatsapp) {
              setNote(r.whatsapp.sent ? { ok: true, text: "WhatsApp sent to customer" } : { ok: false, text: `No WhatsApp: ${r.whatsapp.reason}` });
            }
          });
        }}
        className={`rounded-md border px-2 py-1 text-xs font-medium ${TONE[status] ?? ""} ${pending ? "opacity-60" : ""}`}
      >
        {Object.entries(LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {error && <span role="alert" className="mt-1 text-xs text-red-700">{error}</span>}
      {note && <span role="status" className={`mt-1 max-w-[14rem] text-xs ${note.ok ? "text-green-700" : "text-neutral-500"}`}>{note.text}</span>}
    </span>
  );
}
