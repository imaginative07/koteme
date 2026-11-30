import Link from "next/link";
import { ActionForm, AuthCard, Field } from "@/components/ui/form";
import { loginAction } from "../actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reset?: string; verified?: string; invited?: string }> }) {
  const params = await searchParams;
  return (
    <AuthCard title="Log in">
      {params.reset && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Password changed. Log in with your new password.</p>}
      {params.invited && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Invite accepted. Log in with your new password.</p>}
      {params.verified && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Email confirmed. You can log in now.</p>}
      <ActionForm action={loginAction} submitLabel="Log in">
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
      </ActionForm>
      <div className="mt-4 flex justify-between text-sm text-neutral-600">
        <Link href="/forgot-password" className="underline">Forgot password?</Link>
        <Link href="/signup" className="underline">Create an account</Link>
      </div>
      <p className="mt-2 text-center text-sm text-neutral-600"><Link href="/verify-email" className="underline">Resend confirmation</Link></p>
    </AuthCard>
  );
}
