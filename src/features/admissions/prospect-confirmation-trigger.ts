import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import { triggerProspectConfirmationSend } from "@/lib/inngest/functions/prospect-confirmation-send";

type BillProspectConfirmationRpcRow = {
  status: string;
  confirmation_id: string;
  ledger_entry_id: string | null;
  new_balance: number | null;
  // Code review fix (000143): distinguishes a fresh bill from an idempotent
  // replay of an already-processed prospect - without this, a second
  // billing attempt for the same prospect (however it might happen) would
  // re-fire the Inngest send job and email the applicant twice.
  was_fresh: boolean;
};

// Story 10.5: mirrors notifications/trigger.ts's shape, but creates its own
// service-role client rather than accepting one - the caller (the public
// admissions Route Handler) has no Supabase client in scope at all
// (createPublicProspectSubmission, in public-portal-service.ts, is
// similarly self-contained). A lookup/billing failure here must never fail
// the caller's own submission response - the prospect application itself
// already succeeded by the time this is called, matching this route's own
// established "nothing past this point may turn into a false
// SUBMISSION_FAILED response" posture.
export async function triggerProspectApplicationConfirmation(
  tenantId: string,
  prospectId: string,
): Promise<void> {
  try {
    const supabase = createServiceRoleSupabaseClient();
    const { data, error } = await supabase.rpc(
      "bill_prospect_application_confirmation",
      { p_tenant_id: tenantId, p_prospect_id: prospectId },
    );

    const row = Array.isArray(data)
      ? (data[0] as BillProspectConfirmationRpcRow | undefined)
      : (data as BillProspectConfirmationRpcRow | null);

    if (error || !row) {
      // Code review fix: this branch previously returned silently - a
      // genuine DB error billing a prospect (not a business-logic block,
      // which is a normal 'blocked'/'module_inactive' status, not an
      // error) vanished with zero operational visibility, inconsistent
      // with the outer catch below, which does log.
      console.error(
        `[admissions] bill_prospect_application_confirmation failed for tenant ${tenantId}, prospect ${prospectId}:`,
        error,
      );
      return;
    }

    // AC3: a blocked or module-inactive outcome must never fire a send -
    // only a genuinely billed 'sent' outcome triggers the Inngest job.
    // was_fresh additionally guards against re-sending on a replay (see
    // the type's own comment). confirmation_id comes straight back from
    // the billing RPC itself (widened to include it) - a follow-up table
    // read via this service-role client would fail outright, since
    // service_role has no implicit SELECT grant on
    // prospect_application_confirmations (only `authenticated` was
    // granted, matching every other table in this codebase's own
    // established "service_role has no implicit table access" posture).
    if (row.status !== "sent" || !row.was_fresh) {
      return;
    }

    try {
      await triggerProspectConfirmationSend({
        confirmationId: row.confirmation_id,
        tenantId,
      });
    } catch (sendTriggerError) {
      // Code review fix: billing already committed by this point (the
      // credit is spent) - if inngest.send() itself throws, the
      // confirmation row must not stay email_status='pending' forever,
      // since the Inngest job that would otherwise resolve it never even
      // started. Mark it failed directly here rather than relying on a
      // job that was never queued.
      const supabase = createServiceRoleSupabaseClient();
      await supabase.rpc("mark_prospect_confirmation_email_result", {
        p_confirmation_id: row.confirmation_id,
        p_email_status: "failed",
        p_send_error:
          sendTriggerError instanceof Error
            ? sendTriggerError.message
            : "PROSPECT_CONFIRMATION_SEND_TRIGGER_FAILED",
      });
      throw sendTriggerError;
    }
  } catch (error) {
    console.error(
      `[admissions] failed to trigger application confirmation for tenant ${tenantId}, prospect ${prospectId}:`,
      error,
    );
  }
}
