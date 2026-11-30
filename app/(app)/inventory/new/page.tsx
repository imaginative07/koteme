import Link from "next/link";
import { redirect } from "next/navigation";
import { inventorySetup, prepareInventory } from "@/modules/inventory/service";
import { ItemForm } from "../item-form";
import { Notices, inventoryContext } from "../shared";

export default async function NewItemPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const ctx = await inventoryContext();
  if (!ctx.enabled || !ctx.can("inventory.items")) redirect("/inventory");
  await prepareInventory(ctx.actor);
  const { categories } = await inventorySetup(ctx.actor);
  return (
    <main>
      <Link href="/inventory" className="text-sm underline">← Inventory</Link>
      <h1 className="mt-2 text-2xl font-semibold">Add item</h1>
      <Notices sp={sp} />
      <ItemForm categories={categories} />
    </main>
  );
}
