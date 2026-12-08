import { requireSuperadmin } from "@/lib/auth/session";
import { DISPOSABLE_DOMAINS } from "@/lib/auth/email-domain";
import { signupSettings } from "@/modules/admin/service";
import { setBlockedDomainsAction, setGoogleLoginAction, setSignupOpenAction } from "./actions";

export default async function SignupSettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  await requireSuperadmin();
  const s = await signupSettings();
  return (
    <main className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Sign-up</h1>
        <p className="mt-1 text-sm text-neutral-600">Who can create a new printing unit. Existing accounts are not affected by these rules.</p>
      </div>
      {sp.ok && <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{sp.ok}</p>}
      {sp.error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{sp.error}</p>}

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-4">
        <div>
          <h2 className="font-medium">New sign-ups are {s.open ? <span className="text-green-700">open</span> : <span className="text-red-700">closed</span>}</h2>
          <p className="text-sm text-neutral-600">When closed, the sign-up page refuses new accounts.</p>
        </div>
        <form action={setSignupOpenAction}>
          <input type="hidden" name="open" value={s.open ? "0" : "1"} />
          <button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">{s.open ? "Close sign-up" : "Open sign-up"}</button>
        </form>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white p-4">
        <div>
          <h2 className="font-medium">Google sign-in is {s.google ? <span className="text-green-700">on</span> : <span className="text-red-700">off</span>}</h2>
          <p className="text-sm text-neutral-600">Shows “Continue with Google” on the login and sign-up pages. It also needs the Google keys on the server{process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET ? " (found)" : " (not set yet)"}. Closed sign-up and blocked domains apply to Google sign-ups too.</p>
        </div>
        <form action={setGoogleLoginAction}>
          <input type="hidden" name="on" value={s.google ? "0" : "1"} />
          <button className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm">{s.google ? "Turn off" : "Turn on"}</button>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Email checks on every new sign-up</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-neutral-700">
          <li>The email domain must really receive mail (it must have a mail server in DNS).</li>
          <li>Test and example domains (example.com, .test, .local …) are refused.</li>
          <li>{DISPOSABLE_DOMAINS.length} known temporary-email services are refused (mailinator, yopmail, temp-mail, testform.xyz …).</li>
          <li>The domains you list below are refused too.</li>
          <li>Every new account must confirm its email (link sent at sign-up) before it can log in.</li>
        </ul>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-4">
        <h2 className="font-medium">Your blocked domains</h2>
        <p className="mt-1 text-sm text-neutral-600">One per line. A domain also blocks its subdomains (blocking <code>spam.com</code> blocks <code>mail.spam.com</code>).</p>
        <form action={setBlockedDomainsAction} className="mt-3 space-y-3">
          <textarea name="domains" rows={8} defaultValue={s.blockedDomains.join("\n")} placeholder={"spamdomain.com\nanother-fake.net"} className="block w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-sm" />
          <button className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Save blocked domains</button>
        </form>
      </section>
    </main>
  );
}
