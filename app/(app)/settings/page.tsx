import { requireTenantWith } from "@/lib/auth/session";
import { ultraMsgFromEnv } from "@/lib/notify/whatsapp";
import { ActionForm, Field, SelectField } from "@/components/ui/form";
import { canonicalState, stateOptions } from "@/lib/geo/india-states";
import { saveUnitProfileAction, uploadLogoAction } from "./actions";

export default async function SettingsPage() {
  const { organization: o, role, can } = await requireTenantWith();
  const isFree = !!o.plan?.isFree;
  return (
    <main className="max-w-2xl">
      <h1 className="mb-2 text-2xl font-semibold">Unit settings</h1>
      <p className="mb-6 text-sm text-neutral-600">These details appear on your quotation PDFs.{isFree ? " Terms & conditions and your logo appear on PDFs on the Pro and Max plans." : ""}</p>
      {!can("settings.edit") ? (
        <p className="text-sm text-neutral-600">You do not have permission to change these details. Ask the unit owner.</p>
      ) : (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <ActionForm action={saveUnitProfileAction} submitLabel="Save">
            <Field label="Printing unit name" name="name" required defaultValue={o.name} />
            <Field label="Address" name="address" defaultValue={o.address ?? ""} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="City" name="city" defaultValue={o.city ?? ""} />
              <SelectField label="State" name="state" options={stateOptions(o.state)} defaultValue={canonicalState(o.state)} />
              <Field label="GSTIN" name="gstin" defaultValue={o.gstin ?? ""} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Contact number" name="phone" type="tel" defaultValue={o.phone ?? ""} />
              <Field label="Alternate number" name="altPhone" type="tel" defaultValue={o.altPhone ?? ""} />
            </div>
            {role === "OWNER" && <label className="flex items-start gap-3 rounded-md border border-neutral-200 bg-neutral-50 p-3">
              <input type="checkbox" name="whatsappOnStatus" defaultChecked={o.whatsappOnStatus} className="mt-1" />
              <span className="text-sm">
                <span className="font-medium">WhatsApp the customer when a job&apos;s status changes</span>
                <span className="block text-neutral-600">e.g. “Hello Ravi, your order “Visiting cards” with {o.name} is ready. Thank you.” Sent to the customer&apos;s WhatsApp number, else their mobile.</span>
                {!ultraMsgFromEnv().configured() && <span className="mt-1 block text-amber-700">WhatsApp sending is not set up on this server yet, so no messages go out.</span>}
              </span>
            </label>}
            <label className="block">
              <span className="text-sm font-medium">Terms &amp; conditions (printed on quotations)</span>
              <textarea name="termsText" rows={6} defaultValue={o.termsText ?? ""} className="mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm" />
            </label>
          </ActionForm>
          <div className="mt-8 border-t border-neutral-100 pt-6">
            <h2 className="font-medium">Logo</h2>
            <p className="mt-1 text-sm text-neutral-600">PNG or JPEG, up to 500 KB and 2000 × 2000 pixels. Shown in the app header{isFree ? "; on quotation PDFs on the Pro and Max plans." : " and on your quotation PDFs."}</p>
            {o.logoUrl ? (
              <div className="mt-3 flex items-center gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element -- private image from our own route */}
                <img src={`/settings/logo?v=${o.updatedAt.getTime()}`} alt="Current logo" className="h-16 w-auto max-w-[200px] rounded border border-neutral-200 bg-white object-contain p-1" />
                <div className="w-40">
                  <ActionForm action={uploadLogoAction} submitLabel="Remove logo">
                    <input type="hidden" name="remove" value="1" />
                  </ActionForm>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-sm text-neutral-500">No logo yet.</p>
            )}
            <div className="mt-3">
              <ActionForm action={uploadLogoAction} submitLabel="Upload logo">
                <input type="file" name="logo" accept="image/png,image/jpeg" required className="text-sm" />
              </ActionForm>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
