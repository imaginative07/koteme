import Link from "next/link";
import { ActionForm, AuthCard, Field } from "@/components/ui/form";
import { getCurrentUser } from "@/lib/auth/session";
import { findInvite } from "@/modules/staff/service";
import { acceptInviteAction } from "./actions";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await findInvite(token);
  if (!invite) return <AuthCard title="Invite not valid"><p>This invite link is invalid, already used or expired. Ask the unit owner for a new one.</p></AuthCard>;
  const user = await getCurrentUser();
  const signedInAsInvitee = user?.email === invite.email;
  return (
    <AuthCard title={`Join ${invite.unitName}`}>
      <p className="mb-4 text-sm text-neutral-700">Invite for <strong>{invite.email}</strong>.</p>
      {invite.accountExists && !signedInAsInvitee ? (
        <p className="text-sm">An account with this email already exists. <Link className="underline" href="/login">Log in as {invite.email}</Link>, then open this link again.</p>
      ) : (
        <ActionForm action={acceptInviteAction} submitLabel="Accept invite">
          <input type="hidden" name="token" value={token} />
          {!invite.accountExists && (
            <>
              <Field label="Your name" name="name" required autoComplete="name" />
              <Field label="Choose a password" name="password" type="password" required autoComplete="new-password" hint="At least 10 characters" />
            </>
          )}
        </ActionForm>
      )}
    </AuthCard>
  );
}
