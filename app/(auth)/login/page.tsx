import Link from "next/link";
import { ActionForm, AuthCard, CheckboxField, Field } from "@/components/ui/form";
import { GoogleButton } from "@/components/ui/google-button";
import { isGoogleEnabled } from "@/modules/accounts/google";
import { loginAction } from "../actions";
import { DISABLED_MESSAGE } from "@/modules/admin/org-state";

const LOGIN_ERRORS: Record<string, string> = {
  google_unverified: "Google could not confirm that email address. Use an email you have verified with Google.",
  google_disabled: "Google sign-in is switched off at the moment. Log in with your email and password.",
  google_closed: "Sign-up is closed at the moment.",
  google_domain: "That email address cannot be used to sign up.",
  google_admin: "This is a platform admin account. Log in with your email and password.",
  google_merge: "This account needs to be merged by support before it can sign in with Google.",
  rate_limited: "Too many attempts. Try again in a few minutes.",
  account_disabled: DISABLED_MESSAGE,
  no_unit: "This account has no printing unit. Contact support.",
  AccessDenied: "Google sign-in was cancelled or not allowed.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string; verified?: string; invited?: string; error?: string }> }) {
  const params = await searchParams;
  const google = await isGoogleEnabled();
  const error = params.error ? (LOGIN_ERRORS[params.error] ?? "Sign-in failed. Try again.") : null;
  return (
    <AuthCard title="Log in">
      {params.reset && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Password changed. Log in with your new password.</p>}
      {params.invited && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Invite accepted. Log in with your new password.</p>}
      {params.verified && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Email confirmed. You can log in now.</p>}
      {error && <p role="alert" className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {google && <GoogleButton />}
      <ActionForm action={loginAction} submitLabel="Log in">
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
        <CheckboxField label="Remember me" name="remember" />
      </ActionForm>
      <div className="mt-4 flex justify-between text-sm text-neutral-600">
        <Link href="/forgot-password" className="underline">Forgot password?</Link>
        <Link href="/signup" className="underline">Create account</Link>
      </div>
    </AuthCard>
  );
}
