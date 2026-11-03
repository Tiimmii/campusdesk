import "server-only";

import { NonRetriableError } from "inngest";

import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { sendEmail } from "@/lib/email/mailer";
import { NotificationEmail } from "@/lib/email/templates/notification";
import { getTenantBrandingForServiceRoleSend } from "@/features/branding/queries";
import { getCanonicalAppUrl } from "@/lib/auth/app-url";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

const NOTIFICATION_SEND_EVENT_NAME = "notification.email.requested";

type NotificationSendEventData = {
  notificationIds: string[];
  tenantId: string;
};

type PendingNotificationEmailRow = {
  notification_id: string;
  tenant_id: string;
  recipient_email: string;
  title: string;
  body: string;
  action_url: string | null;
};

type NotificationResult = {
  notification_id: string;
  email_status: "sent" | "failed";
  email_error: string | null;
};

// Story 10.4: create_notification (000139) has already created the in-app
// notification row (visible immediately) by the time this fires - this
// function only sends the email half.
export async function triggerNotificationEmail(
  data: NotificationSendEventData,
) {
  if (data.notificationIds.length === 0) {
    return;
  }

  return inngest.send({
    name: NOTIFICATION_SEND_EVENT_NAME,
    data: buildEventEnvelope<NotificationSendEventData>(data, {
      tenantId: data.tenantId,
      version: 1,
    }),
  });
}

export const processNotificationSend = inngest.createFunction(
  {
    id: "process-notification-send",
    triggers: [{ event: NOTIFICATION_SEND_EVENT_NAME }],
    // Shares staff-bulk-import.ts's/broadcast-send.ts's own Resend-relay
    // throttling lane - a fourth independent lane would reproduce the
    // provider_rejected failures that shared lane exists to prevent.
    concurrency: {
      key: "'records-bulk-import-invite-relay'",
      limit: 1,
      scope: "account",
    },
  },
  async ({ event, step }) => {
    const envelope =
      event.data as InngestEventEnvelope<NotificationSendEventData>;
    const { notificationIds, tenantId } = envelope.data;
    // Declared outside the try block (code review fix) so the catch handler
    // can see which ids already have a real, computed outcome - otherwise a
    // later failure (e.g. record-results itself throwing) would blanket-mark
    // every id in notificationIds as failed, including ones that were
    // genuinely sent by the loop below.
    const results: NotificationResult[] = [];

    try {
      const rows = await step.run("load-pending-emails", async () => {
        const supabase = createServiceRoleSupabaseClient();
        const { data, error } = await supabase.rpc(
          "get_pending_notification_emails",
          { p_notification_ids: notificationIds },
        );

        if (error || !data) {
          throw new Error("NOTIFICATION_SEND_PAYLOAD_LOAD_FAILED");
        }

        return data as PendingNotificationEmailRow[];
      });

      if (rows.length === 0) {
        return;
      }

      const branding = await step.run("load-branding", async () => {
        return getTenantBrandingForServiceRoleSend(tenantId);
      });

      const appUrl = getCanonicalAppUrl();

      for (const [index, row] of rows.entries()) {
        // Same throttle rationale as staff-bulk-import.ts's/broadcast-send.ts's
        // own send loops: a tight sequential loop can outrun Resend's
        // documented ~2 req/s rate limit.
        if (index > 0) {
          await step.sleep(
            `notification-throttle-${row.notification_id}`,
            "1s",
          );
        }

        const outcome = await step.run(
          `send-notification-${row.notification_id}`,
          async (): Promise<{
            status: "sent" | "failed";
            error: string | null;
          }> => {
            try {
              await sendEmail({
                to: row.recipient_email,
                subject: row.title,
                react: NotificationEmail({
                  title: row.title,
                  body: row.body,
                  actionUrl: row.action_url
                    ? `${appUrl}${row.action_url}`
                    : null,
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
                    : "NOTIFICATION_SEND_UNKNOWN_ERROR",
              };
            }
          },
        );

        results.push({
          notification_id: row.notification_id,
          email_status: outcome.status,
          email_error: outcome.error,
        });
      }

      await step.run("record-results", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("record_notification_email_results", {
          p_results: results,
        });
      });
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "NOTIFICATION_SEND_UNKNOWN_ERROR";

      // A failure anywhere above (payload/branding load, or record-results
      // itself throwing after some sends already succeeded) must still
      // resolve every STILL-UNRESOLVED notification to a terminal
      // email_status - not leave them stuck 'queued' forever. Ids already
      // present in `results` (code review fix) are excluded here and
      // re-submitted as-is below, so a genuinely successful send from the
      // loop is never overwritten with a false 'failed'.
      const alreadyResolved = new Set(
        results.map((result) => result.notification_id),
      );
      const stillPending = notificationIds
        .filter((notificationId) => !alreadyResolved.has(notificationId))
        .map((notificationId) => ({
          notification_id: notificationId,
          email_status: "failed" as const,
          email_error: reason,
        }));

      await step.run("fail-all-pending", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("record_notification_email_results", {
          p_results: [...results, ...stillPending],
        });
      });

      throw new NonRetriableError(reason);
    }
  },
);
