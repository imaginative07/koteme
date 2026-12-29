import Link from "next/link";
import { requireTenantWith } from "@/lib/auth/session";
import { ultraMsgFromEnv } from "@/lib/notify/whatsapp";
import { ActionForm, Field, SelectField } from "@/components/ui/form";
import { canonicalState, stateOptions } from "@/lib/geo/india-states";
import { hasPassword } from "@/modules/accounts/accounts";
import { changePasswordAction, saveBankDetailsAction, saveUnitProfileAction, uploadLogoAction } from "./actions";

export default async function SettingsPage() {
  const { user, organization: o, role, can } = await requireTenantWith();
  const editUnit = can("settings.edit");
  const withPassword = await hasPassword(user.id);
  const isFree = !!o.plan?.isFree;
  return (
    <main className="max-w-2xl">
      <h1 className="mb-2 text-2xl font-semibold">{editUnit ? "Unit settings" : "Settings"}</h1>
      {editUnit && <p className="mb-6 text-sm text-neutral-600">These details appear on your quotation PDFs.{isFree ? " Terms & conditions and your logo appear on PDFs on the Pro and Max plans." : ""}</p>}
      {editUnit && (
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
                <span className="block text-neutral-600">e.g. “Hello Ravi, your order “Visiting cards” with {o.name} is ready. Thank you.” Sent to the customer&apos;s mobile number (without a valid one, to a WhatsApp number saved earlier).</span>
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
      {role === "OWNER" && (
        <section className="mt-6 rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="font-medium">Bank details</h2>
          <p className="mb-4 mt-1 text-sm text-neutral-600">Printed on all your quotation PDFs, earlier ones too, so customers know where to pay. Check the numbers carefully. Only you can change them, not your staff. Leave everything empty to print nothing.</p>
          <ActionForm action={saveBankDetailsAction} submitLabel="Save bank details">
            <Field label="Account holder name" name="bankAccountName" autoComplete="off" defaultValue={o.bankAccountName ?? ""} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bank name" name="bankName" autoComplete="off" defaultValue={o.bankName ?? ""} />
              <Field label="Branch" name="bankBranch" autoComplete="off" defaultValue={o.bankBranch ?? ""} />
              <Field label="Account number" name="bankAccountNumber" autoComplete="off" defaultValue={o.bankAccountNumber ?? ""} />
              <Field label="IFSC" name="bankIfsc" autoComplete="off" defaultValue={o.bankIfsc ?? ""} hint="11 characters, e.g. SBIN0001234" />
            </div>
            <Field label="UPI ID (optional)" name="upiId" autoComplete="off" defaultValue={o.upiId ?? ""} hint="e.g. name@bank" />
          </ActionForm>
        </section>
      )}
      <section className="mt-6 rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="font-medium">Change password</h2>
        {withPassword ? (
          <>
            <p className="mb-4 mt-1 text-sm text-neutral-600">For your own login. You will be logged out on every device and log in again with the new password.</p>
            <ActionForm action={changePasswordAction} submitLabel="Change password">
              <Field label="Current password" name="current" type="password" required autoComplete="current-password" />
              <Field label="New password" name="password" type="password" required autoComplete="new-password" hint="At least 10 characters" />
              <Field label="Repeat new password" name="confirm" type="password" required autoComplete="new-password" />
            </ActionForm>
          </>
        ) : (
          <p className="mt-1 text-sm text-neutral-600">You sign in with Google, so your account has no password yet. To set one, use <Link href="/forgot-password" className="underline">Forgot password?</Link> and follow the link we email you.</p>
        )}
      </section>
    </main>
  );
}
