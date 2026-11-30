import { ActionForm, AuthCard, Field } from "@/components/ui/form";
import { resetPasswordAction } from "../actions";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) return <AuthCard title="Reset your password"><p>This link is missing its token. Request a new one.</p></AuthCard>;
  return (
    <AuthCard title="Choose a new password">
      <ActionForm action={resetPasswordAction} submitLabel="Save password">
        <input type="hidden" name="token" value={token} />
        <Field label="New password" name="password" type="password" required autoComplete="new-password" hint="At least 10 characters" />
        <Field label="Repeat new password" name="confirm" type="password" required autoComplete="new-password" />
      </ActionForm>
    </AuthCard>
  );
}
