import { ActionForm, AuthCard, Field } from "@/components/ui/form";
import { forgotPasswordAction } from "../actions";

export default function ForgotPasswordPage() {
  return (
    <AuthCard title="Reset your password">
      <ActionForm action={forgotPasswordAction} submitLabel="Send reset link">
        <Field label="Email" name="email" type="email" required autoComplete="email" />
      </ActionForm>
    </AuthCard>
  );
}
