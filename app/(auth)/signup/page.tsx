import Link from "next/link";
import { ActionForm, AuthCard, Field } from "@/components/ui/form";
import { signupAction } from "../actions";

export default function SignupPage() {
  return (
    <AuthCard title="Create your printing unit">
      <ActionForm action={signupAction} submitLabel="Create account">
        <Field label="Your name" name="name" required autoComplete="name" />
        <Field label="Printing unit name" name="unitName" required autoComplete="organization" />
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Phone" name="phone" type="tel" required autoComplete="tel" />
        <div className="grid grid-cols-2 gap-3">
          <Field label="City" name="city" autoComplete="address-level2" />
          <Field label="State" name="state" autoComplete="address-level1" />
        </div>
        <Field label="Password" name="password" type="password" required autoComplete="new-password" hint="At least 10 characters" />
      </ActionForm>
      <p className="mt-4 text-sm text-neutral-600">
        Already have an account? <Link href="/login" className="underline">Log in</Link>
      </p>
    </AuthCard>
  );
}
