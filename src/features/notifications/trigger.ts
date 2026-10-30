import "server-only";

import type { createServerSupabaseClient } from "@/lib/supabase/server";
import { triggerNotificationEmail } from "@/lib/inngest/functions/notification-send";

type ServerSupabaseClient = Awaited<
  ReturnType<typeof createServerSupabaseClient>
>;

// Story 10.4: called by every triggering Server Action right after its own
// RPC (publish_assessment_results, record_payment) succeeds - looks up
// exactly the notification rows that call just created (scoped by
// category + relatedEntityId, not a time window - see this story's own
// Context Dev Notes for why this shape was chosen over widening each
// triggering RPC's own return signature), then fires the Inngest email job.
// A lookup/trigger failure here must never fail the caller's own action -
// the notification/billing-equivalent step (create_notification) already
// committed inside the triggering RPC's own transaction; only the email
// send is best-effort from this point on, mirroring composeBroadcast's own
// "queue_broadcast already committed, don't let a downstream trigger
// failure look like the whole action failed" posture (s14-3).
export async function triggerPendingNotificationEmails(
  supabase: ServerSupabaseClient,
  tenantId: string,
  category:
    | "examination"
    | "payment"
    | "admissions"
    | "role_approval"
    | "attendance",
  relatedEntityId: string,
): Promise<void> {
  try {
    const { data, error } = await supabase.rpc(
      "list_pending_notification_ids_for_entity",
      {
        p_tenant_id: tenantId,
        p_category: category,
        p_related_entity_id: relatedEntityId,
      },
    );

    if (error || !data || (data as string[]).length === 0) {
      return;
    }

    await triggerNotificationEmail({
      notificationIds: data as string[],
      tenantId,
    });
  } catch (error) {
    console.error(
      `[notifications] failed to trigger notification email for tenant ${tenantId}, category ${category}, entity ${relatedEntityId}:`,
      error,
    );
  }
}
