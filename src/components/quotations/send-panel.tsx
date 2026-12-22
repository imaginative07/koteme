"use client";

import { useState, useTransition } from "react";
import { MAX_MESSAGE, waLink } from "@/modules/quotations/wa-link";

type Prepare = (id: string) => Promise<{ ok: true; message: string; phone: string | null } | { ok: false; error: string }>;
type Auto = (id: string, message: string) => Promise<{ ok: true; note: string } | { ok: false; error: string }>;

/** "Quotation ready — send it": own WhatsApp (editable message + link) or automatic send from Koteme's number. */
export function SendPanel(props: { quotationId: string; number: string; customer: string | null; hasNumber: boolean; autoAvailable: boolean; prepare: Prepare; auto: Auto }) {
  const [message, setMessage] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  const prepare = () =>
    start(async () => {
      setStatus(null);
      const r = await props.prepare(props.quotationId);
      if (!r.ok) return setStatus({ kind: "error", text: r.error });
      setMessage(r.message);
      setPhone(r.phone);
    });
  const autoSend = () =>
    start(async () => {
      setStatus(null);
      const r = await props.auto(props.quotationId, message ?? "");
      setStatus(r.ok ? { kind: "ok", text: r.note } : { kind: "error", text: r.error });
    });

  const openPdf = (
    <a href={`/quotations/${props.quotationId}/pdf`} target="_blank" rel="noopener" className="rounded-md border border-green-700 bg-white px-4 py-2 text-sm font-medium text-green-800">Open PDF</a>
  );

  return (
    <section id="send" className="mt-4 rounded-lg border border-green-200 bg-green-50/60 p-4">
      <h2 className="font-medium text-green-900">Quotation {props.number} is ready — send it to {props.customer ?? "the customer"}</h2>
      {message === null ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={pending} onClick={prepare} className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? "Preparing…" : "Send on WhatsApp"}</button>
          {openPdf}
          {props.autoAvailable && props.hasNumber && (
            <button type="button" disabled={pending} onClick={autoSend} className="rounded-md border border-green-700 bg-white px-4 py-2 text-sm text-green-800 disabled:opacity-60">Send automatically (PDF)</button>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <label className="block text-sm">
            <span className="font-medium">Message</span> <span className="text-xs text-neutral-500">(you can change it; the link opens the PDF for 30 days)</span>
            <textarea value={message} maxLength={MAX_MESSAGE} rows={6} onChange={(e) => setMessage(e.target.value)} className="mt-1 block w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm" />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <a href={waLink(phone, message)} target="_blank" rel="noopener noreferrer" className="rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white">Open WhatsApp</a>
            {openPdf}
            {props.autoAvailable && props.hasNumber && <button type="button" disabled={pending} onClick={autoSend} className="rounded-md border border-green-700 bg-white px-4 py-2 text-sm text-green-800 disabled:opacity-60">{pending ? "Sending…" : "Send automatically instead"}</button>}
            <button type="button" onClick={() => navigator.clipboard?.writeText(message)} className="text-sm underline">Copy message</button>
          </div>
          {!phone && <p className="text-xs text-neutral-600">The customer has no WhatsApp number saved — WhatsApp will ask you to pick the contact.</p>}
        </div>
      )}
      {!props.hasNumber && props.autoAvailable && message === null && <p className="mt-2 text-xs text-neutral-600">Automatic sending needs the customer&apos;s WhatsApp or mobile number.</p>}
      {status && <p role={status.kind === "error" ? "alert" : "status"} className={`mt-2 text-sm ${status.kind === "error" ? "text-red-700" : "text-green-800"}`}>{status.text}</p>}
    </section>
  );
}
