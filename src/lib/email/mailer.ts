import "server-only";

import { render } from "@react-email/render";
import { NonRetriableError } from "inngest";
import { Resend } from "resend";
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

// Resend client is created lazily so this module can be imported without
// requiring RESEND_API_KEY when shouldUseResend() is false.
function getResendClient() {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new NonRetriableError(
      "RESEND_API_KEY is not configured - required whenever shouldUseResend() is true.",
    );
  }

  return new Resend(apiKey);
}

// Resend only when explicitly told to (EMAIL_PROVIDER=resend) or when
// genuinely running in production. Every other case - development, test,
// CI, an unset NODE_ENV, a preview/staging deploy that hasn't set the
// override yet - defaults to the dev path (Nodemailer/Ethereal), which
// requires no configuration and can never accidentally attempt a real
// external send. This is deliberately the inverse of an
// allow-list-by-absence: ambiguous environments fail toward "safe no-op
// test email," never toward "silently need a production API key."
// A signed Storage URL (Resend/Nodemailer both fetch it server-side) rather
// than inline base64 content - the broadcast Inngest job is the only
// caller today, and every attachment it sends already lives in the
// broadcast-attachments bucket (000141), so there is no other content
// shape to support yet.
export type EmailAttachment = {
  filename: string;
  path: string;
  contentType?: string;
};

function shouldUseResend() {
  if (process.env.EMAIL_PROVIDER === "resend") {
    return true;
  }

  return process.env.NODE_ENV === "production";
}

// Environment-aware dispatch: Resend in production (or when explicitly
// overridden via EMAIL_PROVIDER=resend), Nodemailer (Ethereal Email test
// account) everywhere else. Matches architecture.md's "Resend Email
// Workflow Pattern" - callers never need to know which provider is
// actually used.
//
// Accepts a rendered React element for both providers: Resend's SDK
// accepts `react` directly, Nodemailer needs a rendered HTML string, so
// this function renders once via @react-email/render for the Nodemailer
// path only.
//
// Delivery status: this function only reports whether the provider
// *accepted* the send request (network/API-level success). Resend's own
// asynchronous bounce/complaint/delivery-failure webhooks are not wired up
// here - a future story that needs delivery-status visibility should add a
// Route Handler under src/app/api/webhooks/resend/ that records status
// against whatever entity triggered the send.
export async function sendEmail(input: {
  to: string;
  subject: string;
  react: ReactElement;
  attachments?: EmailAttachment[];
}): Promise<{ previewUrl: string | null }> {
  if (!shouldUseResend()) {
    const html = await render(input.react);
    return sendDevEmail({
      to: input.to,
      from: resolveFromAddress(),
      subject: input.subject,
      html,
      attachments: input.attachments,
    });
  }

  const resend = getResendClient();
  const { error } = await resend.emails.send({
    from: resolveFromAddress(),
    to: input.to,
    subject: input.subject,
    react: input.react,
    attachments: input.attachments?.map((attachment) => ({
      filename: attachment.filename,
      path: attachment.path,
      contentType: attachment.contentType,
    })),
  });

  if (error) {
    throw new Error(`Resend email delivery failed: ${error.message}`, {
      cause: error,
    });
  }

  return { previewUrl: null };
}
