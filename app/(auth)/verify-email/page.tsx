import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm, AuthCard, Field } from "@/components/ui/form";
import { resendVerificationAction } from "../actions";
import { verifyEmail } from "@/modules/accounts/accounts";

// GET with a token consumes it. Mail scanners that prefetch links could burn it, so the page
// asks for a click (POST) instead of verifying on load.
async function confirm(formData: FormData) {
  "use server";
  const ok = await verifyEmail(String(formData.get("token") ?? ""));
  redirect(ok ? "/login?verified=1" : "/verify-email?invalid=1");
}

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string; sent?: string; invalid?: string }> }) {
  const params = await searchParams;
  if (params.token) {
    return (
      <AuthCard title="Confirm your email">
        <form action={confirm}>
          <input type="hidden" name="token" value={params.token} />
          <button className="w-full rounded-md bg-neutral-900 px-4 py-2.5 text-white">Confirm my email</button>
        </form>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={params.invalid ? "Link not valid" : "Check your email"}>
      <p className="text-neutral-700">
        {params.invalid
          ? "This confirmation link is invalid, expired or already used. Log in with your password to get a new one, or reset your password."
          : "We sent a confirmation link to your email. Open it to activate your printing unit — you can log in once it is confirmed."}
      </p>
      <div className="mt-6 border-t border-neutral-100 pt-4">
        <p className="mb-3 text-sm text-neutral-600">Didn&apos;t get it? Check your spam folder, or send a new link:</p>
        <ActionForm action={resendVerificationAction} submitLabel="Send a new link">
          <Field label="Email" name="email" type="email" required autoComplete="email" />
        </ActionForm>
      </div>
      <p className="mt-4 text-sm"><Link href="/login" className="underline">Back to log in</Link></p>
    </AuthCard>
  );
}
