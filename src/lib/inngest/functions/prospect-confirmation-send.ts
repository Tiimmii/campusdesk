import "server-only";

import { NonRetriableError } from "inngest";

import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { sendEmail } from "@/lib/email/mailer";
import { ApplicationReceivedEmail } from "@/lib/email/templates/prospect-application-confirmation";
import { getTenantBrandingForServiceRoleSend } from "@/features/branding/queries";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

const PROSPECT_CONFIRMATION_SEND_EVENT_NAME =
  "prospect.confirmation.send.requested";

type ProspectConfirmationSendEventData = {
  confirmationId: string;
  tenantId: string;
};

type ProspectConfirmationSendPayloadRow = {
  tenant_id: string;
  prospect_id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  guardian_email: string | null;
};

// Story 10.5: bill_prospect_application_confirmation (000142) has already
// billed and persisted the confirmation attempt by the time this fires -
// this function only sends. Single recipient, unlike broadcast-send.ts's
// per-recipient loop - no throttle needed for one send.
export async function triggerProspectConfirmationSend(data: {
  confirmationId: string;
  tenantId: string;
}) {
  return inngest.send({
    name: PROSPECT_CONFIRMATION_SEND_EVENT_NAME,
    data: buildEventEnvelope<ProspectConfirmationSendEventData>(data, {
      tenantId: data.tenantId,
      version: 1,
    }),
  });
}

export const processProspectConfirmationSend = inngest.createFunction(
  {
    id: "process-prospect-confirmation-send",
    triggers: [{ event: PROSPECT_CONFIRMATION_SEND_EVENT_NAME }],
    // Shares staff-bulk-import.ts's/broadcast-send.ts's/notification-send.ts's
    // own Resend-relay throttling lane - a fourth independent lane would
    // reproduce the provider_rejected failures that shared lane exists to
    // prevent.
    concurrency: {
      key: "'records-bulk-import-invite-relay'",
      limit: 1,
      scope: "account",
    },
  },
  async ({ event, step }) => {
    const envelope =
      event.data as InngestEventEnvelope<ProspectConfirmationSendEventData>;
    const { confirmationId, tenantId } = envelope.data;
    // Declared outside the try block (code review fix, mirrors
    // notification-send.ts's own `results` variable for the identical
    // reason) so the outer catch can see whether the email itself was
    // already genuinely sent before some *later* step (recording that
    // fact) failed - otherwise a record-result failure after a successful
    // send would get overwritten with a false 'failed' by the catch-all
    // below.
    let sendOutcome: {
      status: "sent" | "failed";
      error: string | null;
    } | null = null;

    try {
      const payload = await step.run("load-payload", async () => {
        const supabase = createServiceRoleSupabaseClient();
        const { data, error } = await supabase.rpc(
          "get_prospect_confirmation_send_payload",
          { p_confirmation_id: confirmationId },
        );

        const row = Array.isArray(data) ? data[0] : data;
        if (error || !row) {
          throw new Error("PROSPECT_CONFIRMATION_SEND_PAYLOAD_LOAD_FAILED");
        }

        return row as ProspectConfirmationSendPayloadRow;
      });

      // Recipient resolution (story's own Dev Notes decision): the
      // Prospect's own email when present, falling back to their
      // primary-contact guardian's - both fields are individually
      // optional on the public admissions form, so neither can be assumed
      // present. Billing has already happened by this point (in
      // bill_prospect_application_confirmation) - a missing recipient
      // does not un-spend the credit, matching queue_broadcast's own
      // "billed even if delivery ultimately fails" posture.
      const recipientEmail = payload.email ?? payload.guardian_email;

      if (!recipientEmail) {
        await step.run("mark-no-recipient", async () => {
          const supabase = createServiceRoleSupabaseClient();
          await supabase.rpc("mark_prospect_confirmation_email_result", {
            p_confirmation_id: confirmationId,
            p_email_status: "failed",
            p_send_error: "PROSPECT_CONFIRMATION_NO_RECIPIENT_EMAIL",
          });
        });
        return;
      }

      const branding = await step.run("load-branding", async () => {
        return getTenantBrandingForServiceRoleSend(tenantId);
      });

      const outcome = await step.run(
        "send-confirmation",
        async (): Promise<{
          status: "sent" | "failed";
          error: string | null;
        }> => {
          try {
            await sendEmail({
              to: recipientEmail,
              subject: `Thanks for applying to ${branding.displayName}!`,
              react: ApplicationReceivedEmail({
                firstName: payload.first_name,
                tenantName: branding.displayName,
                branding: {
                  displayName: branding.displayName,
                  logoUrl: branding.logoUrl,
                  accentColor: branding.accentColor,
                  primaryColor: branding.primaryColor,
                  fontFamily: branding.fontFamily,
                },
              }),
            });
            return { status: "sent", error: null };
          } catch (error) {
            return {
              status: "failed",
              error:
                error instanceof Error
                  ? error.message
                  : "PROSPECT_CONFIRMATION_SEND_UNKNOWN_ERROR",
            };
          }
        },
      );
      // Visible to the outer catch (code review fix) - the email may have
      // already genuinely sent even if the record-result step below fails.
      sendOutcome = outcome;

      await step.run("record-result", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("mark_prospect_confirmation_email_result", {
          p_confirmation_id: confirmationId,
          p_email_status: outcome.status,
          p_send_error: outcome.error,
        });
      });
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "PROSPECT_CONFIRMATION_SEND_UNKNOWN_ERROR";

      // Code review fix: a failure anywhere above must still resolve the
      // confirmation to a terminal email_status - not leave it stuck
      // 'pending' forever. But if the email was already genuinely sent
      // (sendOutcome.status === 'sent') and only the *recording* of that
      // fact failed (e.g. a transient error calling record-result), retry
      // recording the real 'sent' outcome here rather than overwriting a
      // successful delivery with a false 'failed'.
      await step.run("fail-confirmation", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("mark_prospect_confirmation_email_result", {
          p_confirmation_id: confirmationId,
          p_email_status: sendOutcome?.status ?? "failed",
          p_send_error: sendOutcome?.error ?? reason,
        });
      });

      throw new NonRetriableError(reason);
    }
  },
);
