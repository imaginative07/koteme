/**
 * WhatsApp sending. Provider: UltraMsg (what the old app used), configured with
 * ULTRAMSG_INSTANCE_ID and ULTRAMSG_TOKEN in the environment — never in code. Tests inject a fake.
 * Without configuration nothing is sent (the caller reports "WhatsApp is not set up").
 */
export interface WhatsAppSender {
  configured(): boolean;
  send(to: string, body: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Sends a file (base64) with a caption. Optional: callers fall back to a text message. */
  /** uncertain = no clear answer (timeout, network, 5xx): it may have been delivered, so do not resend. */
  sendDocument?(to: string, doc: { filename: string; base64: string; caption: string }): Promise<{ ok: true } | { ok: false; error: string; uncertain?: boolean }>;
}

/** India-first phone → E.164 ("+919876543210"); null if it cannot be a mobile number. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return /^\+\d{10,15}$/.test(d) ? d : null;
  d = d.replace(/^0+/, "");
  if (d.length === 10) return /^[6-9]/.test(d) ? `+91${d}` : null;
  if (d.length === 12 && d.startsWith("91")) return `+${d}`;
  return null;
}

/** A customer's WhatsApp number is their mobile. The separate number saved in the past counts only when the mobile is not usable. */
export function customerWhatsApp(c: { mobile: string | null; whatsapp: string | null } | null | undefined): string | null {
  return toE164(c?.mobile) ?? toE164(c?.whatsapp);
}

export function ultraMsgFromEnv(): WhatsAppSender {
  const instance = process.env.ULTRAMSG_INSTANCE_ID ?? "";
  const token = process.env.ULTRAMSG_TOKEN ?? "";
  return {
    configured: () => !!instance && !!token,
    async sendDocument(to, doc) {
      if (!instance || !token) return { ok: false, error: "WhatsApp is not set up" };
      try {
        const res = await fetch(`https://api.ultramsg.com/${encodeURIComponent(instance)}/messages/document`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token, to, filename: doc.filename, document: doc.base64, caption: doc.caption }),
          signal: AbortSignal.timeout(30_000),
        });
        const data = (await res.json().catch(() => ({}))) as { sent?: string | boolean; error?: unknown };
        if (res.status >= 500) return { ok: false, error: `Provider error (${res.status})`, uncertain: true };
        if (!res.ok || data.error) return { ok: false, error: `Provider rejected the document (${res.status})` };
        return { ok: true };
      } catch {
        return { ok: false, error: "No answer from the WhatsApp provider", uncertain: true };
      }
    },
    async send(to, body) {
      if (!instance || !token) return { ok: false, error: "WhatsApp is not set up" };
      try {
        const res = await fetch(`https://api.ultramsg.com/${encodeURIComponent(instance)}/messages/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token, to, body }),
          signal: AbortSignal.timeout(10_000),
        });
        const data = (await res.json().catch(() => ({}))) as { sent?: string | boolean; error?: unknown };
        if (!res.ok || data.error) return { ok: false, error: `Provider error (${res.status})` };
        return { ok: true };
      } catch {
        return { ok: false, error: "Could not reach the WhatsApp provider" };
      }
    },
  };
}
