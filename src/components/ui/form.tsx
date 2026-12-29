"use client";

import { startTransition, useActionState } from "react";

export type FormState = { error?: string; message?: string; /** Log in only: too many wrong passwords. */ locked?: boolean } | undefined;

type Props = {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  children: React.ReactNode;
  /** Shown under the message, for example a next step after an error. */
  after?: (state: FormState) => React.ReactNode;
};

/** Small wrapper: server action + pending state + error/success message. */
export function ActionForm({ action, submitLabel, children, after }: Props) {
  const [state, formAction, pending] = useActionState(action, undefined);
  // React resets a <form action> after every submit, wiping what the user typed even when the server
  // returns a validation error. Submitting through onSubmit keeps the values (no-JS still posts via action).
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  };
  return (
    <form action={formAction} onSubmit={onSubmit} className="space-y-4">
      {children}
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state?.message && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{state.message}</p>}
      {after?.(state)}
      <button type="submit" disabled={pending} className="w-full rounded-md bg-neutral-900 px-4 py-2.5 text-white disabled:opacity-60">
        {pending ? "Please wait…" : submitLabel}
      </button>
    </form>
  );
}

export function Field(props: { label: string; name: string; type?: string; required?: boolean; autoComplete?: string; defaultValue?: string; hint?: string }) {
  const { label, name, type = "text", required, autoComplete, defaultValue, hint } = props;
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <input
        name={name}
        type={type}
        required={required}
        autoComplete={autoComplete}
        defaultValue={defaultValue}
        className="mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-900"
      />
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

export function SelectField(props: { label: string; name: string; options: readonly string[]; required?: boolean; autoComplete?: string; defaultValue?: string; placeholder?: string }) {
  const { label, name, options, required, autoComplete, defaultValue = "", placeholder = "Select" } = props;
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <select
        name={name}
        required={required}
        autoComplete={autoComplete}
        defaultValue={defaultValue}
        className="mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 outline-none focus:border-neutral-900"
      >
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

export function CheckboxField(props: { label: string; name: string; defaultChecked?: boolean }) {
  const { label, name, defaultChecked } = props;
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="h-4 w-4 rounded border-neutral-300" />
      <span>{label}</span>
    </label>
  );
}

export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-md px-4 py-12">
      <h1 className="mb-6 text-2xl font-semibold">{title}</h1>
      <div className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">{children}</div>
    </main>
  );
}
