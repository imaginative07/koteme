import { ForgotPasswordForm } from "@/components/auth/login-forms";
import { AuthCard } from "@/components/ui/form";
import { forgotPasswordAction } from "../actions";

export default function ForgotPasswordPage() {
  return (
    <AuthCard title="Reset your password">
      <ForgotPasswordForm action={forgotPasswordAction} />
    </AuthCard>
  );
}
