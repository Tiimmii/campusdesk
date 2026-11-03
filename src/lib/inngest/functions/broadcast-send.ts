import "server-only";

import { NonRetriableError } from "inngest";

import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { sendEmail, type EmailAttachment } from "@/lib/email/mailer";
import { BroadcastEmail } from "@/lib/email/templates/broadcast";
import { getTenantBrandingForServiceRoleSend } from "@/features/branding/queries";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

const BROADCAST_SEND_EVENT_NAME = "broadcast.send.requested";

// Signed once, up front, and reused for every recipient's send - a
// broadcast can have up to 5000 recipients throttled 1/s (see the loop
// below), so a worst-case run takes over an hour; this TTL leaves
// generous margin rather than the shorter TTLs used for one-shot
// human-facing downloads elsewhere in this codebase (e.g.
// examination-media-upload.ts's 3600s).
const ATTACHMENT_SIGNED_URL_TTL_SECONDS = 4 * 60 * 60;

type BroadcastAttachmentRow = {
  storage_path: string;
  file_name: string;
  content_type: string;
  file_size_bytes: number;
};

type BroadcastSendEventData = {
  broadcastId: string;
  tenantId: string;
};

type BroadcastSendPayloadRow = {
  subject: string;
  body: string;
  tenant_id: string;
  recipient_type: "profile" | "guardian" | "prospect";
  recipient_id: string;
  email: string;
};

type RecipientResult = {
  recipient_type: "profile" | "guardian" | "prospect";
  recipient_id: string;
  send_status: "sent" | "failed";
  send_error: string | null;
};

// Story 10.3: queue_broadcast (000138) has already billed and persisted the
// exact recipient list by the time this fires - this function only sends.
export async function triggerBroadcastSend(data: BroadcastSendEventData) {
  return inngest.send({
    name: BROADCAST_SEND_EVENT_NAME,
    data: buildEventEnvelope<BroadcastSendEventData>(data, {
      tenantId: data.tenantId,
      version: 1,
    }),
  });
}

export const processBroadcastSend = inngest.createFunction(
  {
    id: "process-broadcast-send",
    triggers: [{ event: BROADCAST_SEND_EVENT_NAME }],
    // Shares staff-bulk-import.ts's own Resend-relay throttling lane
    // (see its comment) - any job sending through the same provider
    // account needs to serialize against every other one, not just
    // against jobs of its own kind, or the same provider_rejected failures
    // that lane was added to prevent can still happen across job types.
    concurrency: {
      key: "'records-bulk-import-invite-relay'",
      limit: 1,
      scope: "account",
    },
  },
  async ({ event, step }) => {
    const envelope = event.data as InngestEventEnvelope<BroadcastSendEventData>;
    const { broadcastId, tenantId } = envelope.data;

    try {
      await step.run("mark-sending", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("mark_broadcast_sending", {
          p_broadcast_id: broadcastId,
        });
      });

      const payload = await step.run("load-payload", async () => {
        const supabase = createServiceRoleSupabaseClient();
        const { data, error } = await supabase.rpc(
          "get_broadcast_send_payload",
          { p_broadcast_id: broadcastId },
        );

        if (error || !data || data.length === 0) {
          throw new Error("BROADCAST_SEND_PAYLOAD_LOAD_FAILED");
        }

        const rows = data as BroadcastSendPayloadRow[];
        return {
          subject: rows[0].subject,
          body: rows[0].body,
          recipients: rows.map((row) => ({
            recipientType: row.recipient_type,
            recipientId: row.recipient_id,
            email: row.email,
          })),
        };
      });

      const branding = await step.run("load-branding", async () => {
        return getTenantBrandingForServiceRoleSend(tenantId);
      });

      // Signed once here (not per-recipient) - the same set of attachments
      // goes out with every send, and re-signing per recipient would be
      // pure waste against a bucket that never changes mid-run.
      const attachments = await step.run(
        "load-attachments",
        async (): Promise<EmailAttachment[]> => {
          const supabase = createServiceRoleSupabaseClient();
          const { data, error } = await supabase.rpc(
            "get_broadcast_attachments",
            { p_broadcast_id: broadcastId },
          );

          if (error) {
            throw new Error("BROADCAST_SEND_ATTACHMENTS_LOAD_FAILED");
          }

          const rows = (data ?? []) as BroadcastAttachmentRow[];
          if (rows.length === 0) return [];

          const { data: signedUrls, error: signError } = await supabase.storage
            .from("broadcast-attachments")
            .createSignedUrls(
              rows.map((row) => row.storage_path),
              ATTACHMENT_SIGNED_URL_TTL_SECONDS,
            );

          if (signError || !signedUrls) {
            throw new Error("BROADCAST_SEND_ATTACHMENTS_SIGN_FAILED");
          }

          return rows.map((row, index) => {
            const signedUrl = signedUrls[index]?.signedUrl;
            if (!signedUrl) {
              throw new Error("BROADCAST_SEND_ATTACHMENTS_SIGN_FAILED");
            }
            return {
              filename: row.file_name,
              path: signedUrl,
              contentType: row.content_type,
            };
          });
        },
      );

      const results: RecipientResult[] = [];

      for (const [index, recipient] of payload.recipients.entries()) {
        // Same throttle rationale as staff-bulk-import.ts's own invite
        // loop: a tight sequential loop of sends can outrun Resend's
        // documented ~2 req/s rate limit.
        if (index > 0) {
          await step.sleep(`broadcast-throttle-${recipient.recipientId}`, "1s");
        }

        const outcome = await step.run(
          `send-${recipient.recipientType}-${recipient.recipientId}`,
          async (): Promise<{
            status: "sent" | "failed";
            error: string | null;
          }> => {
            try {
              await sendEmail({
                to: recipient.email,
                subject: payload.subject,
                attachments,
                react: BroadcastEmail({
                  subject: payload.subject,
                  body: payload.body,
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
                    : "BROADCAST_SEND_UNKNOWN_ERROR",
              };
            }
          },
        );

        results.push({
          recipient_type: recipient.recipientType,
          recipient_id: recipient.recipientId,
          send_status: outcome.status,
          send_error: outcome.error,
        });
      }

      await step.run("record-results", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("record_broadcast_send_results", {
          p_broadcast_id: broadcastId,
          p_results: results,
        });
      });

      await step.run("complete-broadcast", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("complete_broadcast_send", {
          p_broadcast_id: broadcastId,
        });
      });
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "BROADCAST_SEND_UNKNOWN_ERROR";

      // A failure anywhere above (payload/branding load, an unexpected
      // throw outside the per-recipient try/catch) must still resolve the
      // broadcast to a terminal status - not leave it stuck in 'sending'
      // forever. fail_all_pending_broadcast_recipients (000138) handles
      // this without needing the recipient list this catch block may never
      // have reached.
      await step.run("fail-all-pending", async () => {
        const supabase = createServiceRoleSupabaseClient();
        await supabase.rpc("fail_all_pending_broadcast_recipients", {
          p_broadcast_id: broadcastId,
          p_error: reason,
        });
        await supabase.rpc("complete_broadcast_send", {
          p_broadcast_id: broadcastId,
        });
      });

      // Same reasoning as staff-bulk-import.ts's own terminal catch block:
      // the broadcast has already been resolved to a terminal status above
      // - retrying the whole function from here is wasted work at best and
      // wrong at worst (Inngest's own step memoization makes re-running
      // already-succeeded steps safe, but there is no scenario where
      // retrying helps once this catch block has run).
      throw new NonRetriableError(reason);
    }
  },
);
