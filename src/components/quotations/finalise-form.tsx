"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { useDraftState } from "./draft-state";

/**
 * Finalise spends a credit and prices the SAVED draft, so it always asks first,
 * and when the form has unsaved edits it lists them and offers to save them first.
 */
export function FinaliseForm(props: {
  action: (form: FormData) => Promise<void>;
  id: string;
  revision: number;
  version: number;
  cost: number;
  balance: number;
  why: string;
}) {
  const draft = useDraftState();
  const changes = draft?.changes ?? [];
  const missing = draft?.missing ?? [];
  const [asking, setAsking] = useState(false);
  const costText = props.cost === 0 ? "Finalising this is free" : `Finalising costs ${props.cost} credit${props.cost > 1 ? "s" : ""}`;
  const short = props.cost > props.balance;

  return (
    <form action={props.action} className="mt-4 rounded-lg border border-neutral-200 bg-white p-3">
      <input type="hidden" name="id" value={props.id} />
      <input type="hidden" name="revision" value={props.revision} />
      <input type="hidden" name="version" value={props.version} />
      <input type="hidden" name="confirmedCost" value={props.cost} />
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm">
          {costText} — {props.why}. You have {props.balance} credit(s).
        </span>
        {!asking && (
          <button type="button" className="rounded-md bg-green-700 px-4 py-2 text-sm text-white disabled:opacity-60" disabled={short} onClick={() => setAsking(true)}>
            Finalise
          </button>
        )}
        {changes.length > 0 && !asking && <span className="text-xs font-medium text-amber-700">Unsaved changes</span>}
      </div>

      {asking && (
        <div role="alertdialog" aria-label="Confirm finalise" className="mt-3 space-y-3 border-t border-neutral-200 pt-3 text-sm">
          {missing.length > 0 ? (
            <>
              <p className="rounded-md bg-red-50 px-3 py-2 text-red-800">This quotation cannot be finalised yet. Fill in or fix:</p>
              <ul className="list-disc pl-6 text-neutral-700">
                {missing.slice(0, 10).map((m) => <li key={m}>{m}</li>)}
                {missing.length > 10 && <li>…and {missing.length - 10} more</li>}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-md bg-neutral-900 px-3 py-1.5 text-white"
                  onClick={() => {
                    setAsking(false);
                    draft?.setReveal(true);
                    // After the builder re-renders with the outlines, bring the first one into view.
                    setTimeout(() => document.querySelector("#missing-fields, [data-missing]")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
                  }}
                >
                  Show me the fields
                </button>
                <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setAsking(false)}>Cancel</button>
              </div>
              <p className="text-xs text-neutral-500">Then save the draft and click Finalise again.</p>
            </>
          ) : changes.length > 0 ? (
            <>
              <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
                You changed this quotation after saving it. Finalising uses the <strong>last saved version</strong>, not what is on screen. Unsaved changes:
              </p>
              <ul className="list-disc pl-6 text-neutral-700">
                {changes.slice(0, 10).map((c) => <li key={c}>{c}</li>)}
                {changes.length > 10 && <li>…and {changes.length - 10} more</li>}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-md bg-neutral-900 px-3 py-1.5 text-white" onClick={() => { setAsking(false); draft?.save(); }}>
                  Save changes first
                </button>
                <Submit label="Finalise saved version (ignore my changes)" className="rounded-md border border-red-300 px-3 py-1.5 text-red-700" />
                <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setAsking(false)}>Keep editing</button>
              </div>
              <p className="text-xs text-neutral-500">After saving, click Finalise again.</p>
            </>
          ) : (
            <>
              <p>
                Finalise this quotation? {props.cost > 0 ? `${props.cost} credit${props.cost > 1 ? "s" : ""} will be used` : "No credit is used"}. It is priced from the saved version and locked; later changes need a new revision.
              </p>
              <div className="flex flex-wrap gap-2">
                <Submit label="Yes, finalise" className="rounded-md bg-green-700 px-3 py-1.5 text-white" />
                <button type="button" className="rounded-md border px-3 py-1.5" onClick={() => setAsking(false)}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}
    </form>
  );
}

function Submit({ label, className }: { label: string; className: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={`${className} disabled:opacity-60`}>
      {pending ? "Finalising…" : label}
    </button>
  );
}
