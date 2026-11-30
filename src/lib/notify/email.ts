import nodemailer from "nodemailer";

export type Email = { to: string; subject: string; text: string; replyTo?: string; attachments?: { filename: string; content: Buffer; contentType: string }[] };

/** Sends via SMTP_URL when configured; otherwise logs to the server console (local development). */
export async function sendEmail(email: Email): Promise<void> {
  const smtp = process.env.SMTP_URL;
  if (!smtp) {
    if (process.env.NODE_ENV === "production") throw new Error("SMTP_URL is not configured");
    const files = email.attachments?.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ");
    console.info(`[email:dev] to=${email.to} subject="${email.subject}"${files ? ` attachments=${files}` : ""}\n${email.text}`);
    return;
  }
  const transport = nodemailer.createTransport(smtp);
  await transport.sendMail({
    from: process.env.EMAIL_FROM ?? "Koteme <no-reply@koteme.app>",
    to: email.to,
    subject: email.subject,
    text: email.text,
    replyTo: email.replyTo,
    attachments: email.attachments,
  });
}
