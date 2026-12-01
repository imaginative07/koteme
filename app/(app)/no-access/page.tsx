import Link from "next/link";
import { PERMISSIONS, type Permission } from "@/lib/auth/permissions";

export default async function NoAccessPage({ searchParams }: { searchParams: Promise<{ need?: string }> }) {
  const { need } = await searchParams;
  const what = need && need in PERMISSIONS ? PERMISSIONS[need as Permission] : null;
  return (
    <main className="max-w-xl">
      <h1 className="text-2xl font-semibold">No access</h1>
      <p className="mt-3 text-neutral-700">You do not have permission{what ? <> to <strong>{what.charAt(0).toLowerCase() + what.slice(1)}</strong></> : " for this page"}. Ask the unit owner to give you access on the Staff page.</p>
      <Link href="/dashboard" className="mt-4 inline-block underline">Back to the dashboard</Link>
    </main>
  );
}
