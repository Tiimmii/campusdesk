import "server-only";

import { render } from "@react-email/render";
import { NonRetriableError } from "inngest";
import nodemailer, { type Transporter } from "nodemailer";
import type { ReactElement } from "react";

import { sendDevEmail } from "@/lib/email/nodemailer";

function resolveFromAddress() {
  const address = process.env.EMAIL_FROM_ADDRESS;
  const name = process.env.EMAIL_FROM_NAME;

  if (!address) {
    // Missing configuration is permanent, not transient - retrying an
    // Inngest step will fail identically every time. NonRetriableError
    // tells Inngest to stop retrying and fail the run immediately instead
    // of burning through the function's retry budget.
    throw new NonRetriableError(
      "EMAIL_FROM_ADDRESS is not configured - email delivery is not set up.",
    );
  }

  return name ? `${name} <${address}>` : address;
}

// A signed Storage URL (fetched server-side by the mailer) rather than inline
// base64 content - the broadcast Inngest job is the only caller today, and
// every attachment it sends already lives in the broadcast-attachments bucket
// (000141), so there is no other content shape to support yet.
export type EmailAttachment = {
  filename: string;
  path: string;
  contentType?: string;
};

// SMTP only when explicitly told to (EMAIL_PROVIDER=smtp) or when genuinely
// running in production. Every other case - development, test, CI, an unset
// NODE_ENV, a preview deploy that hasn't set the override - defaults to the dev
// path (an Ethereal test inbox), which needs no configuration and can never
// accidentally send a real email. Ambiguous environments fail toward a safe
// no-op test email, never toward needing production credentials.
function shouldUseSmtp() {
  if (process.env.EMAIL_PROVIDER === "smtp") {
    return true;
  }

  return process.env.NODE_ENV === "production";
}

// The SMTP transport is created lazily, once per process, so this module can be
// imported without any SMTP_* variables when the dev path is in use. A failed
// attempt clears the cache so the next send tries again.
let cachedSmtpTransporter: Transporter | null = null;

function getSmtpTransporter(): Transporter {
  if (cachedSmtpTransporter) {
    return cachedSmtpTransporter;
  }

  const host = process.env.SMTP_HOST;
  if (!host) {
    throw new NonRetriableError(
      "SMTP_HOST is not configured - required whenever email is sent through SMTP.",
    );
  }

  const port = Number.parseInt(process.env.SMTP_PORT ?? "587", 10);
  // Port 465 is implicit TLS; 587 (and 25) start plain and upgrade with
  // STARTTLS. SMTP_SECURE overrides the guess either way.
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === "true"
      : port === 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  cachedSmtpTransporter = nodemailer.createTransport({
    host,
    port: Number.isFinite(port) ? port : 587,
    secure,
    ...(user ? { auth: { user, pass } } : {}),
  });
  return cachedSmtpTransporter;
}

// Environment-aware dispatch: SMTP in production (or when explicitly
// overridden via EMAIL_PROVIDER=smtp), an Ethereal test inbox everywhere else.
// Callers never need to know which is used. The element is rendered once with
// @react-email/render, since Nodemailer sends an HTML string.
//
// Delivery status: this only reports whether the SMTP server *accepted* the
// message. Bounces and complaints come back to the sender mailbox, not here.
export async function sendEmail(input: {
  to: string;
  subject: string;
  react: ReactElement;
  attachments?: EmailAttachment[];
}): Promise<{ previewUrl: string | null }> {
  const html = await render(input.react);

  if (!shouldUseSmtp()) {
    return sendDevEmail({
      to: input.to,
      from: resolveFromAddress(),
      subject: input.subject,
      html,
      attachments: input.attachments,
    });
  }

  try {
    await getSmtpTransporter().sendMail({
      from: resolveFromAddress(),
      to: input.to,
      subject: input.subject,
      html,
      attachments: input.attachments?.map((attachment) => ({
        filename: attachment.filename,
        path: attachment.path,
        contentType: attachment.contentType,
      })),
    });
  } catch (error) {
    if (error instanceof NonRetriableError) throw error;
    // Drop a broken connection so the next attempt builds a fresh one.
    cachedSmtpTransporter = null;
    throw new Error(
      `SMTP email delivery failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  return { previewUrl: null };
}
