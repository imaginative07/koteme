import { ActionForm, Field, type FormState } from "@/components/ui/form";
import { WORK_STATUS_LABEL } from "@/modules/jobs/service";

type J = {
  id?: string; customerId?: string; quotationId?: string | null; title?: string; description?: string | null; quantity?: number | null;
  amount?: string | null; paid?: string | null; orderDate?: string | null; deliveryDate?: string | null; workStatus?: string;
};
const sel = "mt-1 block w-full rounded-md border border-neutral-300 bg-white px-3 py-2";

/** showAmount: jobs.money; showPaid: jobs.payments (hidden fields keep their stored values on the server). */
export function JobForm({ action, job, customers, showAmount = true, showPaid = true }: { action: (s: FormState, f: FormData) => Promise<FormState>; job?: J; customers: { id: string; companyName: string }[]; showAmount?: boolean; showPaid?: boolean }) {
  return (
    <ActionForm action={action} submitLabel="Save job">
      {job?.id && <input type="hidden" name="id" value={job.id} />}
      {job?.quotationId && <input type="hidden" name="quotationId" value={job.quotationId} />}
      <label className="block">
        <span className="text-sm font-medium">Customer</span>
        <select name="customerId" required defaultValue={job?.customerId ?? ""} className={sel}>
          <option value="">— choose —</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
        </select>
      </label>
      <Field label="Job" name="title" required defaultValue={job?.title ?? ""} />
      <Field label="Description" name="description" defaultValue={job?.description ?? ""} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Quantity" name="quantity" defaultValue={job?.quantity?.toString() ?? ""} />
        {showAmount && <Field label="Amount ₹" name="amount" defaultValue={job?.amount ?? ""} />}
        {showPaid && <Field label="Paid ₹" name="paid" defaultValue={job?.paid ?? ""} hint="Balance is calculated automatically" />}
        <Field label="Order date" name="orderDate" type="date" defaultValue={job?.orderDate ?? ""} />
        <Field label="Delivery date" name="deliveryDate" type="date" defaultValue={job?.deliveryDate ?? ""} />
        <label className="block">
          <span className="text-sm font-medium">Status</span>
          <select name="workStatus" defaultValue={job?.workStatus ?? "PENDING"} className={sel}>
            {Object.entries(WORK_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
    </ActionForm>
  );
}
