import { input } from "../shared";

type S = { name: string; contactPerson: string | null; phone: string | null; email: string | null; gstin: string | null; address: string | null; notes: string | null };

export function SupplierFields({ s, disabled }: { s?: S; disabled?: boolean }) {
  const v = (x: string | null | undefined) => x ?? "";
  return (
    <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-3">
      <label className="block text-sm"><span className="font-medium">Name</span><input name="name" required maxLength={120} defaultValue={v(s?.name)} className={input} /></label>
      <label className="block text-sm"><span className="font-medium">Contact person</span><input name="contactPerson" maxLength={120} defaultValue={v(s?.contactPerson)} className={input} /></label>
      <label className="block text-sm"><span className="font-medium">Phone</span><input name="phone" maxLength={20} defaultValue={v(s?.phone)} className={input} /></label>
      <label className="block text-sm"><span className="font-medium">Email</span><input name="email" type="email" maxLength={191} defaultValue={v(s?.email)} className={input} /></label>
      <label className="block text-sm"><span className="font-medium">GSTIN</span><input name="gstin" maxLength={20} defaultValue={v(s?.gstin)} className={`${input} uppercase`} /></label>
      <label className="block text-sm sm:col-span-3"><span className="font-medium">Address</span><textarea name="address" rows={2} maxLength={1000} defaultValue={v(s?.address)} className={input} /></label>
      <label className="block text-sm sm:col-span-3"><span className="font-medium">Notes</span><textarea name="notes" rows={2} maxLength={2000} defaultValue={v(s?.notes)} className={input} /></label>
    </fieldset>
  );
}
