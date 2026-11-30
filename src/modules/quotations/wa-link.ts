/** Pure helpers shared by the server and the send panel (no server imports here). */
export const MAX_MESSAGE = 1000;

/** wa.me click-to-chat URL (digits only, no "+"); without a number WhatsApp asks whom to send it to. */
export function waLink(phoneE164: string | null, message: string) {
  const to = phoneE164 ? phoneE164.replace(/\D/g, "") : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(message.slice(0, MAX_MESSAGE))}`;
}
