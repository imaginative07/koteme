"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import type { PriceFieldDef, PriceFieldErrors } from "@/modules/price-masters/registry";

export type PriceFormState = { error?: string; fieldErrors?: PriceFieldErrors } | undefined;

type Props = {
  action: (state: PriceFormState, form: FormData) => Promise<PriceFormState>;
  fields: readonly PriceFieldDef[];
  values: Record<string, string | number | null>;
  lockedFields?: readonly string[];
  hidden: Record<string, string>;
  submitLabel: string;
};

/** Generic edit form for one price row, driven by the registry field definitions. */
export function PriceForm({ action, fields, values, lockedFields = [], hidden, submitLabel }: Props) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state?.fieldErrors ?? {};
  const marked = fields.some((f) => !f.hidden && errors[f.key]);

  // After a refused save, go to the first field that needs fixing.
  useEffect(() => {
    if (state?.fieldErrors) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  // React resets a <form action> after every submit, wiping what the user typed even when the server
  // returns an error. Submitting through onSubmit keeps the values (no-JS still posts via action).
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  };

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className="space-y-4">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.filter((f) => f.hidden).map((f) => (
          // Unused legacy column: keep the stored value (0 for a new row) without showing it.
          <input key={f.key} type="hidden" name={`f.${f.key}`} value={String(values[f.key] ?? 0)} />
        ))}
        {fields.filter((f) => !f.hidden).map((f) => {
          const locked = lockedFields.includes(f.key);
          const value = values[f.key] ?? "";
          const error = errors[f.key];
          const errorId = `error-${f.key}`;
          const invalid = error ? { "aria-invalid": true, "aria-describedby": errorId } : {};
          const border = error ? "border-red-500" : locked ? "border-neutral-200" : "border-neutral-300";
          return (
            <label key={f.key} className="block">
              <span className="text-sm font-medium">
                {f.label}
                {locked && <span className="ml-2 text-xs text-neutral-500">(fixed)</span>}
              </span>
              {f.choices && !locked ? (
                <select name={`f.${f.key}`} defaultValue={String(value)} {...invalid} className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 ${border}`}>
                  {value !== "" && !f.choices.some((c) => String(c.value) === String(value)) && <option value={String(value)}>{String(value)}</option>}
                  {f.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              ) : (
                <input
                  name={`f.${f.key}`}
                  defaultValue={String(value)}
                  readOnly={locked}
                  inputMode={f.kind === "text" ? "text" : "decimal"}
                  {...invalid}
                  className={`mt-1 block w-full rounded-md border px-3 py-2 ${border} ${locked ? "bg-neutral-100 text-neutral-600" : "bg-white"}`}
                />
              )}
              {error && <span id={errorId} className="mt-1 block text-sm text-red-700">{error}</span>}
              {f.hint && <span className="mt-1 block text-xs text-neutral-500">{f.hint}</span>}
            </label>
          );
        })}
      </div>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{marked ? "Not saved. Please fix the fields marked in red." : state.error}</p>}
      <button disabled={pending} className="rounded-md bg-neutral-900 px-4 py-2 text-white disabled:opacity-60">
        {pending ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
