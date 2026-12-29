"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ActionForm, CheckboxField, Field, type FormState } from "@/components/ui/form";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

/** Carries the typed email to the reset page. Not in the address: that ends up in logs and history. */
const RESET_EMAIL = "koteme-reset-email";
const storage = (work: (s: Storage) => void) => {
  try {
    work(window.sessionStorage);
  } catch {
    // Storage is blocked in this browser: the person types the email again.
  }
};

export function LoginForm({ action }: { action: Action }) {
  const keepEmail = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const form = e.currentTarget.closest("form");
    if (form) storage((s) => s.setItem(RESET_EMAIL, String(new FormData(form).get("email") ?? "")));
  };
  return (
    <ActionForm
      action={action}
      submitLabel="Log in"
      after={(state) => state?.locked && (
        <Link href="/forgot-password" onClick={keepEmail} className="block w-full rounded-md border border-neutral-300 bg-white px-4 py-2.5 text-center hover:bg-neutral-50">Reset password</Link>
      )}
    >
      <Field label="Email" name="email" type="email" required autoComplete="email" />
      <Field label="Password" name="password" type="password" required autoComplete="current-password" />
      <CheckboxField label="Remember me" name="remember" />
    </ActionForm>
  );
}

export function ForgotPasswordForm({ action }: { action: Action }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    storage((s) => {
      const email = s.getItem(RESET_EMAIL);
      s.removeItem(RESET_EMAIL);
      const input = box.current?.querySelector<HTMLInputElement>("input[name=email]");
      if (email && input && !input.value) input.value = email;
    });
  }, []);
  return (
    <div ref={box}>
      <ActionForm action={action} submitLabel="Send reset link">
        <Field label="Email" name="email" type="email" required autoComplete="email" />
      </ActionForm>
    </div>
  );
}
