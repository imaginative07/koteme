import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getItem, inventorySetup } from "@/modules/inventory/service";
import { ItemForm } from "../../item-form";
import { Notices, inventoryContext } from "../../shared";

export default async function EditItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const ctx = await inventoryContext();
  if (!ctx.enabled || !ctx.can("inventory.items")) redirect(`/inventory/${id}`);
  const [data, { categories }] = await Promise.all([getItem(ctx.actor, id), inventorySetup(ctx.actor)]);
  if (!data) notFound();
  return (
    <main>
      <Link href={`/inventory/${id}`} className="text-sm underline">← {data.item.name}</Link>
      <h1 className="mt-2 text-2xl font-semibold">Edit item</h1>
      <Notices sp={sp} />
      <ItemForm item={data.item} categories={categories} />
    </main>
  );
}
