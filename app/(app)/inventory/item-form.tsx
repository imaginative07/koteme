import Link from "next/link";
import { STOCK_UNITS } from "@/modules/inventory/service";
import { saveItemAction } from "./actions";
import { btn, input } from "./shared";

type Item = {
  id: string; name: string; categoryId: string; code: string | null; stockUnit: string; purchaseUnit: string | null;
  purchaseFactor: unknown; reorderLevel: unknown; paperQuality: string | null; paperGsm: number | null; sheetSize: string | null; notes: string | null;
};

export function ItemForm({ item, categories }: { item?: Item; categories: { id: string; name: string }[] }) {
  const v = (x: unknown) => (x === null || x === undefined ? "" : String(x));
  return (
    <form action={saveItemAction} className="mt-6 max-w-3xl space-y-5 rounded-lg border border-neutral-200 bg-white p-5">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm sm:col-span-2"><span className="font-medium">Item name</span><input name="name" required maxLength={120} defaultValue={item?.name} placeholder="e.g. Art paper 130 GSM 23X36" className={input} /></label>
        <label className="block text-sm"><span className="font-medium">Code (optional)</span><input name="code" maxLength={40} defaultValue={v(item?.code)} className={input} /></label>
        <label className="block text-sm"><span className="font-medium">Category</span>
          <select name="categoryId" required defaultValue={item?.categoryId} className={input}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        <label className="block text-sm"><span className="font-medium">Count stock in</span>
          <input name="stockUnit" required list="stock-units" maxLength={20} defaultValue={item?.stockUnit ?? "sheet"} className={input} />
        </label>
        <label className="block text-sm"><span className="font-medium">Reorder when at or below</span><input name="reorderLevel" inputMode="decimal" defaultValue={v(item?.reorderLevel) || "0"} className={input} /></label>
      </div>
      <fieldset className="rounded-md border border-neutral-200 p-3">
        <legend className="px-1 text-sm font-medium">Bought in packs? (optional)</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm"><span>Pack name</span><input name="purchaseUnit" list="stock-units" maxLength={20} defaultValue={v(item?.purchaseUnit)} placeholder="e.g. ream, packet, box" className={input} /></label>
          <label className="block text-sm"><span>How many stock units in one pack</span><input name="purchaseFactor" inputMode="decimal" defaultValue={v(item?.purchaseFactor) || "1"} placeholder="e.g. 500" className={input} /></label>
        </div>
      </fieldset>
      <fieldset className="rounded-md border border-neutral-200 p-3">
        <legend className="px-1 text-sm font-medium">Paper details (optional — used later to take paper out automatically for jobs)</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm"><span>Paper quality</span><input name="paperQuality" maxLength={120} defaultValue={v(item?.paperQuality)} placeholder="Art paper" className={input} /></label>
          <label className="block text-sm"><span>GSM</span><input name="paperGsm" inputMode="numeric" defaultValue={v(item?.paperGsm)} className={input} /></label>
          <label className="block text-sm"><span>Sheet size</span><input name="sheetSize" maxLength={40} defaultValue={v(item?.sheetSize)} placeholder="23X36" className={input} /></label>
        </div>
      </fieldset>
      <label className="block text-sm"><span className="font-medium">Notes</span><textarea name="notes" rows={2} maxLength={2000} defaultValue={v(item?.notes)} className={input} /></label>
      <datalist id="stock-units">{STOCK_UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      <div className="flex items-center gap-3">
        <button className={btn}>{item ? "Save item" : "Add item"}</button>
        <Link href={item ? `/inventory/${item.id}` : "/inventory"} className="text-sm underline">Cancel</Link>
      </div>
    </form>
  );
}
