"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import type { StaffFieldErrors } from "@/modules/staff/service";

export type AddStaffState = { error?: string; fieldErrors?: StaffFieldErrors; message?: string } | undefined;

type Props = {
  action: (state: AddStaffState, form: FormData) => Promise<AddStaffState>;
  disabled: boolean;
  minPassword: number;
};

/** Owner adds a staff member who can log in at once, with the password typed here. */
export function AddStaffForm({ action, disabled, minPassword }: Props) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state?.fieldErrors ?? {};

  useEffect(() => {
    const form = formRef.current;
    if (!form || !state) return;
    if (state.message) form.reset();
    else {
      // Keep what was typed, except the password.
      form.querySelector<HTMLInputElement>('[name="password"]')!.value = "";
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [state]);

  // Submitting through onSubmit stops React from clearing the form after a refused save.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => formAction(data));
  };

  const fields = [
    { name: "name", label: "Name", type: "text", required: true },
    { name: "email", label: "Email", type: "email", required: true },
    { name: "phone", label: "Mobile (optional)", type: "tel", required: false },
    // Shown as typed: the owner has to pass it on.
    { name: "password", label: "Password", type: "text", required: true, hint: `At least ${minPassword} characters. Give it to them yourself: it is not emailed.` },
  ] as const;

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className="mt-3 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => {
          const error = errors[f.name];
          return (
            <label key={f.name} className="block">
              <span className="text-sm font-medium">{f.label}</span>
              <input
                name={f.name}
                type={f.type}
                required={f.required}
                autoComplete="off"
                {...(error ? { "aria-invalid": true, "aria-describedby": `staff-error-${f.name}` } : {})}
                className={`mt-1 block w-full rounded-md border bg-white px-3 py-2 text-sm ${error ? "border-red-500" : "border-neutral-300"}`}
              />
              {error && <span id={`staff-error-${f.name}`} className="mt-1 block text-sm text-red-700">{error}</span>}
              {"hint" in f && <span className="mt-1 block text-xs text-neutral-500">{f.hint}</span>}
            </label>
          );
        })}
      </div>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state?.message && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{state.message}</p>}
      <button disabled={disabled || pending} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-50">
        {pending ? "Adding…" : "Add staff"}
      </button>
    </form>
  );
}
