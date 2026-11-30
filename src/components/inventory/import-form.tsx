"use client";

import { useActionState } from "react";

type State = { error?: string; errors?: string[]; more?: number } | undefined;

export function ImportForm({ action }: { action: (s: State, f: FormData) => Promise<State> }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="mt-4 space-y-3 rounded-lg border border-neutral-200 bg-white p-4">
      <input type="file" name="file" accept=".csv,text/csv" required className="block text-sm" />
      {state?.error && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{state.error}</p>
          {state.errors && <ul className="mt-1 list-disc pl-5">{state.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          {!!state.more && <p className="mt-1">…and {state.more} more.</p>}
        </div>
      )}
      <button disabled={pending} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-60">{pending ? "Importing…" : "Import items"}</button>
    </form>
  );
}
