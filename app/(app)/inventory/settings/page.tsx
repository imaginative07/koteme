import Link from "next/link";
import { inventorySetup, prepareInventory } from "@/modules/inventory/service";
import { archiveLocationAction, deleteCategoryAction, multiLocationAction, saveCategoryAction, saveLocationAction } from "../actions";
import { settingsAction } from "../more-actions";
import { prisma } from "@/lib/db/prisma";
import { NoAccess, Notices, UpgradeNote, btn, input, inventoryContext } from "../shared";

export default async function InventorySettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.can("inventory.items")) return <NoAccess />;
  if (ctx.enabled) await prepareInventory(ctx.actor);
  const setup = await inventorySetup(ctx.actor);
  const edit = ctx.enabled;
  return (
    <main className="max-w-3xl">
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <h1 className="mt-2 text-2xl font-semibold">Categories &amp; stores</h1>
      {!ctx.enabled && <UpgradeNote hasData={setup.categories.length > 0} />}
      <Notices sp={sp} />

      {ctx.can("settings.edit") && <UnitSettings orgId={ctx.organization.id} edit={edit} />}

      <section className="mt-6">
        <h2 className="font-medium">Stores</h2>
        <div className="mt-2 rounded-lg border border-neutral-200 bg-white p-4 text-sm">
          <p>{setup.multiLocation ? "You keep stock in several stores / godowns." : "You keep all stock in one store."}</p>
          {edit && ctx.can("settings.edit") && (
            <form action={multiLocationAction} className="mt-2">
              <input type="hidden" name="on" value={setup.multiLocation ? "0" : "1"} />
              <button className="rounded-md border border-neutral-300 px-3 py-1.5">{setup.multiLocation ? "Use one store only" : "Use several stores"}</button>
            </form>
          )}
          {setup.multiLocation && (
            <ul className="mt-3 divide-y divide-neutral-100">
              {setup.locations.map((l) => (
                <li key={l.id} className="flex items-center gap-2 py-2">
                  <form action={saveLocationAction} className="flex flex-1 gap-2">
                    <input type="hidden" name="id" value={l.id} />
                    <input name="name" defaultValue={l.name} disabled={!edit} maxLength={60} className={`${input} mt-0`} aria-label="Store name" />
                    {edit && <button className="rounded-md border border-neutral-300 px-3">Rename</button>}
                  </form>
                  {l.isDefault ? <span className="text-xs text-neutral-500">main</span> : edit && (
                    <form action={archiveLocationAction}><input type="hidden" name="id" value={l.id} /><button className="text-xs text-red-700 underline">Remove</button></form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {setup.multiLocation && edit && (
            <form action={saveLocationAction} className="mt-2 flex gap-2">
              <input name="name" required maxLength={60} placeholder="New store, e.g. Godown 2" className={`${input} mt-0`} />
              <button className={btn}>Add</button>
            </form>
          )}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="font-medium">Categories</h2>
        <ul className="mt-2 divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white px-4 text-sm">
          {setup.categories.map((c) => (
            <li key={c.id} className="flex items-center gap-2 py-2">
              <form action={saveCategoryAction} className="flex flex-1 gap-2">
                <input type="hidden" name="id" value={c.id} />
                <input name="name" defaultValue={c.name} disabled={!edit} maxLength={60} className={`${input} mt-0`} aria-label="Category name" />
                {edit && <button className="rounded-md border border-neutral-300 px-3">Rename</button>}
              </form>
              <span className="w-16 text-right text-xs text-neutral-500">{c.items} item{c.items === 1 ? "" : "s"}</span>
              {edit && c.items === 0 && <form action={deleteCategoryAction}><input type="hidden" name="id" value={c.id} /><button className="text-xs text-red-700 underline">Remove</button></form>}
            </li>
          ))}
        </ul>
        {edit && (
          <form action={saveCategoryAction} className="mt-2 flex gap-2">
            <input name="name" required maxLength={60} placeholder="New category" className={`${input} mt-0`} />
            <button className={btn}>Add</button>
          </form>
        )}
      </section>
    </main>
  );
}

async function UnitSettings({ orgId, edit }: { orgId: string; edit: boolean }) {
  const o = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { inventoryWastagePct: true, inventoryLowStockEmail: true } });
  return (
    <section className="mt-6">
      <h2 className="font-medium">Settings</h2>
      <form action={settingsAction} className="mt-2 flex flex-wrap items-end gap-4 rounded-lg border border-neutral-200 bg-white p-4 text-sm">
        <label className="block"><span>Extra paper for jobs (wastage %)</span>
          <input name="wastagePct" inputMode="decimal" defaultValue={Number(o.inventoryWastagePct)} disabled={!edit} className={`${input} w-28`} />
        </label>
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="lowStockEmail" defaultChecked={o.inventoryLowStockEmail} disabled={!edit} />Email me daily when items are out of stock or low</label>
        {edit && <button className={btn}>Save</button>}
      </form>
    </section>
  );
}
