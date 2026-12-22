"use client";

import { useEffect, useRef } from "react";

export type FinaliseAsk = { id: string; revision: number; version: number; total: number; cost: number; balance: number; why: string };

const credits = (n: number) => `${n} credit${n === 1 ? "" : "s"}`;

/** Asks before a credit is spent. The draft is already saved, and the form cannot be edited while this is open. */
export function FinaliseDialog({ ask, pending, onConfirm, onCancel }: { ask: FinaliseAsk; pending: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  const short = ask.cost > ask.balance;
  return (
    <dialog
      ref={ref}
      aria-labelledby="finalise-title"
      className="m-auto w-full max-w-md rounded-lg border border-neutral-200 bg-white p-5 text-sm backdrop:bg-black/40"
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onCancel();
      }}
    >
      <h2 id="finalise-title" className="text-base font-semibold">Finalise this quotation?</h2>
      <p className="mt-2">Total: <strong>₹{ask.total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></p>
      <p className="mt-2">
        {ask.cost === 0 ? "Finalising this is free" : `Finalising costs ${credits(ask.cost)}`} — {ask.why}. You have {credits(ask.balance)}.
      </p>
      {short ? (
        <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-red-800">Not enough credits. The quotation is saved as a draft.</p>
      ) : (
        <p className="mt-2 text-neutral-600">It is locked after this; later changes need a new revision.</p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" disabled={pending} className="rounded-md border px-3 py-1.5 disabled:opacity-60" onClick={onCancel}>{short ? "Close" : "Cancel"}</button>
        {!short && (
          <button type="button" disabled={pending} className="rounded-md bg-green-700 px-3 py-1.5 text-white disabled:opacity-60" onClick={onConfirm}>{pending ? "Finalising…" : "Yes, finalise"}</button>
        )}
      </div>
    </dialog>
  );
}
