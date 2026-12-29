import { ActionForm, Field, type FormState } from "@/components/ui/form";

type C = { id?: string; companyName?: string; contactPerson?: string | null; mobile?: string | null; taxNumber?: string | null; email?: string | null; address?: string | null };

export function CustomerForm({ action, customer }: { action: (s: FormState, f: FormData) => Promise<FormState>; customer?: C }) {
  return (
    <ActionForm action={action} submitLabel="Save customer">
      {customer?.id && <input type="hidden" name="id" value={customer.id} />}
      <Field label="Company / name" name="companyName" required defaultValue={customer?.companyName ?? ""} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Contact person" name="contactPerson" defaultValue={customer?.contactPerson ?? ""} />
        <Field label="Email" name="email" type="email" defaultValue={customer?.email ?? ""} />
        <Field label="Mobile" name="mobile" type="tel" defaultValue={customer?.mobile ?? ""} hint="Also used for WhatsApp." />
        <Field label="GST / TAX no" name="taxNumber" defaultValue={customer?.taxNumber ?? ""} />
      </div>
      <Field label="Address" name="address" defaultValue={customer?.address ?? ""} />
    </ActionForm>
  );
}
