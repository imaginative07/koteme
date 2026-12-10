"use client";

import { useState } from "react";

/**
 * A button that asks "are you sure?" on the page itself (no browser popup) before it submits its form.
 * Put it inside a <form>: the first click shows the question, "Yes" submits, "Cancel" closes it.
 */
export function ConfirmSubmit({ label, question, confirmLabel = "Yes, remove", className = "text-sm text-red-700 underline" }: { label: string; question: string; confirmLabel?: string; className?: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <button type="button" className={className} onClick={() => setAsking(true)}>{label}</button>;
  }
  return (
    <div role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm">
      <span className="text-red-900">{question}</span>
      <button type="submit" className="rounded-md bg-red-700 px-3 py-1 font-medium text-white hover:bg-red-800">{confirmLabel}</button>
      <button type="button" className="rounded-md border border-neutral-300 bg-white px-3 py-1" onClick={() => setAsking(false)}>Cancel</button>
    </div>
  );
}
