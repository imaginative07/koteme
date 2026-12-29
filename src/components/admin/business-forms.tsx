"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";

/** The set-password link is returned to the page once (never put in a URL or redirect). */
export type LinkState = { error?: string; link?: string; emailed?: boolean; organizationId?: string; email?: string } | undefined;
export type RemoveState = { error?: string } | undefined;

const input = "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-neutral-900";

function Text({ label, name, type = "text", required, hint, defaultValue }: { label: string; name: string; type?: string; required?: boolean; hint?: string; defaultValue?: string }) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <input name={name} type={type} required={required} defaultValue={defaultValue} autoComplete="off" className={input} />
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

/** One-time set-password link with a copy button. Shown once; it is never put in the page URL. */
function OneTimeLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Set-password link" className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 font-mono text-xs" />
        <button type="button" onClick={copy} className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm">{copied ? "Copied" : "Copy link"}</button>
      </div>
      <p className="text-xs text-neutral-600">Works once and expires in 1 hour. Send it only to the owner (for example on WhatsApp). Anyone with this link can set the password.</p>
    </div>
  );
}

type CreateAction = (s: LinkState, f: FormData) => Promise<LinkState>;

export function CreateBusinessForm({ action }: { action: CreateAction }) {
  // "Add another" remounts the form: fresh fields, and the one-time link is dropped from memory.
  const [round, setRound] = useState(0);
  return <CreateBusinessRound key={round} action={action} again={() => setRound((r) => r + 1)} />;
}

function CreateBusinessRound({ action, again }: { action: CreateAction; again: () => void }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  if (state?.link && state.organizationId) {
    return (
      <div className="space-y-4 rounded-lg border border-green-200 bg-green-50 p-4">
        <p role="status" className="text-sm text-green-900">
          Business created and active. The owner ({state.email}) is verified and logs in with this email once they set a password.
          {state.emailed ? " We also emailed them this link." : " The email could not be sent, so pass this link on yourself."}
        </p>
        <OneTimeLink link={state.link} />
        <div className="flex gap-4 text-sm">
          <Link href={`/admin/units/${state.organizationId}`} className="underline">Open the business</Link>
          <button type="button" onClick={again} className="underline">Add another</button>
        </div>
      </div>
    );
  }
  return (
    <form action={formAction} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Text label="Printing unit name" name="unitName" required />
        <Text label="Phone" name="phone" type="tel" required hint="Used for the owner and the unit." />
        <Text label="City" name="city" />
        <Text label="State" name="state" />
        <Text label="Owner's name" name="ownerName" required />
        <Text label="Owner's email (login)" name="email" type="email" required hint="Check it carefully: it is marked as verified without an email check." />
      </div>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      <button disabled={pending} className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-60">{pending ? "Creating…" : "Create business"}</button>
      <p className="text-xs text-neutral-500">The unit starts on the free plan with its monthly credits. You get a one-time link for the owner to set their password.</p>
    </form>
  );
}

export function OwnerLinkButton({ organizationId, action }: { organizationId: string; action: (s: LinkState, f: FormData) => Promise<LinkState> }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <div className="space-y-2">
      <form action={formAction} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="organizationId" value={organizationId} />
        <button disabled={pending} className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm disabled:opacity-60">{pending ? "Please wait…" : "Make a set-password link"}</button>
        <span className="text-xs text-neutral-500">For the owner when email does not work. Cancels any earlier link.</span>
      </form>
      {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
      {state?.link && <OneTimeLink link={state.link} />}
    </div>
  );
}

/**
 * GitHub-style removal: the superadmin must TYPE the owner's email (paste and drop are blocked) before
 * the button works. The server checks the typed text again.
 */
export function RemoveBusiness({ organizationId, unitName, phrase, action }: { organizationId: string; unitName: string; phrase: string; action: (s: RemoveState, f: FormData) => Promise<RemoveState> }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [state, formAction, pending] = useActionState(action, undefined);
  const field = useRef<HTMLInputElement>(null);
  const matches = typed.trim().toLowerCase() === phrase.trim().toLowerCase();

  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !pending && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pending]);

  const close = () => {
    setOpen(false);
    setTyped("");
  };
  const block = (e: React.SyntheticEvent) => e.preventDefault();

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700 hover:bg-red-50">Delete business</button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onMouseDown={(e) => e.target === e.currentTarget && !pending && close()}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="remove-title" aria-describedby="remove-desc" className="w-full max-w-md rounded-lg bg-white p-5 shadow-lg">
            <h2 id="remove-title" className="text-lg font-semibold">Delete {unitName}?</h2>
            <div id="remove-desc" className="mt-2 space-y-2 text-sm text-neutral-700">
              <p>Its people are signed out and cannot log in. It is left out of the platform figures.</p>
              <p>Quotations, jobs, customers and prices are <strong>kept</strong>, and you can restore it later from Units → Removed.</p>
            </div>
            <form action={formAction} className="mt-4 space-y-3">
              <input type="hidden" name="organizationId" value={organizationId} />
              <label className="block text-sm">
                <span>To confirm, type <strong className="select-none break-all font-mono">{phrase}</strong> below:</span>
                <input
                  ref={field}
                  name="confirm"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onPaste={block}
                  onDrop={block}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className={input}
                />
              </label>
              {state?.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" disabled={pending} onClick={close} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">Cancel</button>
                <button disabled={!matches || pending} className="rounded-md bg-red-700 px-3 py-1.5 text-sm text-white disabled:opacity-40">{pending ? "Deleting…" : "Delete this business"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Two clicks: "Release" explains what happens, the second button does it.
 * `password`: what releaseStaff does to their login: an unconfirmed email blocks it, an imported one is cleared.
 */
export function ReleaseStaff({ organizationId, membershipId, name, email, password, action }: { organizationId: string; membershipId: string; name: string; email: string | null; password: "kept" | "blocked" | "cleared"; action: (f: FormData) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} aria-label={`Release ${name}`} className="mt-1 rounded border border-red-300 bg-white px-2 py-0.5 text-red-700 hover:bg-red-50">Release</button>;
  }
  return (
    <form
      action={(f) => startTransition(() => action(f))}
      className="mt-1 max-w-60 space-y-2 rounded border border-red-200 bg-red-50 p-2 text-left text-neutral-700"
    >
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <p>Release {name} from this unit? They are signed out and lose access to it. Their past work stays here. Restoring the unit does not bring them back; its owner would have to invite them again.</p>
      {password !== "kept" && (
        <p className="font-medium text-red-800">
          {password === "cleared" ? "Their password is deleted, because the unit's owner chose it in the old app." : "Their current password stops working, because the unit's owner chose it."}{" "}
          To log in again they must be able to open emails sent to <span className="break-all">{email ?? "their email (none saved)"}</span>. Check this address with them first.
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" autoFocus disabled={pending} onClick={() => setOpen(false)} className="rounded border border-neutral-300 bg-white px-2 py-0.5">Cancel</button>
        <button disabled={pending} className="rounded bg-red-700 px-2 py-0.5 text-white disabled:opacity-60">{pending ? "Releasing…" : "Yes, release"}</button>
      </div>
    </form>
  );
}
