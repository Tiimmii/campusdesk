import "server-only";

import nodemailer, { type Transporter } from "nodemailer";

import type { EmailAttachment } from "@/lib/email/mailer";

// Development-only transport: an Ethereal Email test account, created once
// per dev-server process and reused (do not call createTestAccount() per
// send - it provisions a new throwaway inbox each time). Never used in
// production/staging - see sendEmail() in ./mailer.ts for the environment
// branch. No real credentials, no real external delivery, no dependency on
// Supabase's own local Mailpit container (confirmed unreachable from the
// host - see this story's Context notes).
let cachedTransporterPromise: Promise<Transporter> | null = null;

async function getDevTransporter(): Promise<Transporter> {
  if (!cachedTransporterPromise) {
    cachedTransporterPromise = nodemailer
      .createTestAccount()
      .then((account) =>
        nodemailer.createTransport({
          host: account.smtp.host,
          port: account.smtp.port,
          secure: account.smtp.secure,
          auth: {
            user: account.user,
            pass: account.pass,
          },
        }),
      )
      .catch((error: unknown) => {
        // A rejected promise is still non-null, so without this the cache
        // would permanently poison itself on the first transient failure
        // (e.g. no connectivity to Ethereal's API at that moment) - every
        // later send in this process would fail identically until a
        // restart. Clear the cache so the next call gets a fresh attempt.
        cachedTransporterPromise = null;
        throw error;
      });
  }

  return cachedTransporterPromise;
}

export async function sendDevEmail(input: {
  to: string;
  from: string;
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
}): Promise<{ previewUrl: string | null }> {
  const transporter = await getDevTransporter();

  const info = await transporter.sendMail({
    from: input.from,
    to: input.to,
    subject: `[DEV] ${input.subject}`,
    html: input.html,
    attachments: input.attachments?.map((attachment) => ({
      filename: attachment.filename,
      path: attachment.path,
      contentType: attachment.contentType,
    })),
  });

  const previewUrl = nodemailer.getTestMessageUrl(info) || null;

  if (previewUrl) {
    console.log(`[email:dev] Preview: ${previewUrl}`);
  }

  return { previewUrl };
}
