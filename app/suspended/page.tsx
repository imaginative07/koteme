import { logoutAction } from "../(auth)/actions";

export const metadata = { title: "Account suspended — Koteme" };

export default function SuspendedPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold">This printing unit is suspended</h1>
      <p className="mt-3 text-neutral-600">Access to this unit has been turned off by Koteme. If you think this is a mistake, please contact Koteme support.</p>
      <form action={logoutAction} className="mt-6">
        <button className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Log out</button>
      </form>
    </main>
  );
}
