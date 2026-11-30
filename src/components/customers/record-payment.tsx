"use client";

import { startTransition, useActionState, useRef } from "react";
import { recordPaymentAction } from "../../../app/(app)/jobs/actions";

const input = "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm";

/** Quick "money received" form on the job page; the amount defaults to the balance due. */
export function RecordPayment({ jobId, balance, today }: { jobId: string; balance: number | null; today: string }) {
  const [state, action, pending] = useActionState(recordPaymentAction, undefined);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      action={action}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="space-y-3"
    >
      <input type="hidden" name="jobId" value={jobId} />
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2 block text-sm">
          <span className="font-medium">Amount received ₹</span>
          <input name="amount" type="number" min="0.01" step="0.01" required defaultValue={balance && balance > 0 ? balance.toFixed(2) : ""} className={input} />
        </label>
        <label className="block text-sm">
          <span className="font-medium">Method</span>
          <select name="method" defaultValue="cash" className={input}>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="bank">Bank transfer</option>
            <option value="cheque">Cheque</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium">Date</span>
          <input name="receivedOn" type="date" max={today} defaultValue={today} className={input} />
        </label>
      </div>
      <label className="block text-sm">
        <span className="font-medium">Note</span> <span className="text-neutral-500">(optional)</span>
        <input name="note" maxLength={200} placeholder="e.g. advance, final payment, UPI ref" className={input} />
      </label>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state?.message && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{state.message}</p>}
      <button disabled={pending} className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? "Saving…" : "Record payment"}</button>
    </form>
  );
}
