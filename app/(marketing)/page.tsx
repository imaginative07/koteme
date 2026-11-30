import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-20 text-center">
      <h1 className="text-4xl font-semibold">Koteme</h1>
      <p className="mt-4 text-lg text-neutral-600">Accurate print quotations in minutes, priced from your own rates.</p>
      <div className="mt-8 flex justify-center gap-3">
        <Link href="/signup" className="rounded-md bg-neutral-900 px-5 py-2.5 text-white">Create your printing unit</Link>
        <Link href="/login" className="rounded-md border border-neutral-300 px-5 py-2.5">Log in</Link>
      </div>
    </main>
  );
}
