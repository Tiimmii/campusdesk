import "server-only";

import { NonRetriableError } from "inngest";

import { inngest } from "@/lib/inngest/client";
import {
  buildEventEnvelope,
  type InngestEventEnvelope,
} from "@/lib/inngest/events";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// S11-3 (Story 7.3): assessments.status transitions scheduled -> active ->
// completed via this durable workflow (step.sleepUntil), not a lazy
// on-access check - the exact pattern the exam-module prior-art comparison
// doc flagged as [ADOPT] (durable sleep-until-a-future-event workflows with
// event-based cancellation). Participant-entry eligibility
// (start_assessment_session/redeem_assessment_access_code,
// 000061_assessment_sessions.sql) checks both a coarse status gate
// ('scheduled' or 'active' - allowing both means a delayed or missed
// transition here can never incorrectly BLOCK entry) and the actual
// scheduled_opens_at/scheduled_closes_at timestamp window (the
// fine-grained gate). After the final transition, this workflow also
// sweeps any session still stuck in_progress into 'expired'
// (expire_stale_assessment_sessions) - see that RPC's own comment.

const ASSESSMENT_SCHEDULED_EVENT_NAME = "assessment.scheduled";
const ASSESSMENT_REVOKED_EVENT_NAME = "assessment.revoked";

type AssessmentScheduledEventData = {
  assessmentId: string;
  tenantId: string;
  scheduledOpensAt: string;
  scheduledClosesAt: string;
};

export async function triggerAssessmentScheduled(
  data: AssessmentScheduledEventData,
) {
  return inngest.send({
    name: ASSESSMENT_SCHEDULED_EVENT_NAME,
    data: buildEventEnvelope<AssessmentScheduledEventData>(data, {
      tenantId: data.tenantId,
      version: 1,
    }),
  });
}

// Sent whenever a save/archive/delete moves an assessment away from the
// 'scheduled' state before the workflow would otherwise have fired -
// mirrors the bulk-import cancel-event precedent (cancelStaffBulkImportRun)
// exactly, so a stale sleeping workflow never fires against changed data.
export async function triggerAssessmentRevoked(
  assessmentId: string,
  tenantId: string,
) {
  return inngest.send({
    name: ASSESSMENT_REVOKED_EVENT_NAME,
    data: buildEventEnvelope<{ assessmentId: string }>(
      { assessmentId },
      { tenantId, version: 1 },
    ),
  });
}

export const processAssessmentStatusTransitions = inngest.createFunction(
  {
    id: "process-assessment-status-transitions",
    triggers: [{ event: ASSESSMENT_SCHEDULED_EVENT_NAME }],
    cancelOn: [
      {
        event: ASSESSMENT_REVOKED_EVENT_NAME,
        match: "data.data.assessmentId",
      },
    ],
  },
  async ({ event, step }) => {
    const envelope =
      event.data as InngestEventEnvelope<AssessmentScheduledEventData>;
    const { assessmentId, tenantId, scheduledOpensAt, scheduledClosesAt } =
      envelope.data;

    await step.sleepUntil("wait-for-scheduled-opens-at", scheduledOpensAt);

    // Code review fix: {data, error} was previously discarded entirely -
    // a failed RPC call left the assessment permanently stuck at
    // 'scheduled' with no retry and no error surfaced anywhere. A DB/
    // network error is retriable (rethrow lets Inngest's default retry
    // policy handle it); a no-op CAS (status was not 'scheduled' when
    // this ran) is NOT retriable - the precondition already permanently
    // failed, and a manual edit moving status away from 'scheduled'
    // should have sent assessment.revoked to cancel this workflow
    // entirely, so reaching a no-op here indicates a real inconsistency
    // worth surfacing loudly rather than retrying forever.
    await step.run("advance-to-active", async () => {
      const supabase = createServiceRoleSupabaseClient();
      const { data, error } = await supabase.rpc("advance_assessment_status", {
        p_tenant_id: tenantId,
        p_assessment_id: assessmentId,
        p_expected_status: "scheduled",
        p_next_status: "active",
      });
      if (error) {
        throw new Error(
          `advance_assessment_status (scheduled -> active) failed for assessment ${assessmentId}: ${error.message}`,
        );
      }
      const [result] = data ?? [];
      if (!result?.id) {
        throw new NonRetriableError(
          `advance_assessment_status no-op for assessment ${assessmentId} (scheduled -> active) - status was not 'scheduled'.`,
        );
      }
    });

    await step.sleepUntil("wait-for-scheduled-closes-at", scheduledClosesAt);

    await step.run("advance-to-completed", async () => {
      const supabase = createServiceRoleSupabaseClient();
      const { data, error } = await supabase.rpc("advance_assessment_status", {
        p_tenant_id: tenantId,
        p_assessment_id: assessmentId,
        p_expected_status: "active",
        p_next_status: "completed",
      });
      if (error) {
        throw new Error(
          `advance_assessment_status (active -> completed) failed for assessment ${assessmentId}: ${error.message}`,
        );
      }
      const [result] = data ?? [];
      if (!result?.id) {
        throw new NonRetriableError(
          `advance_assessment_status no-op for assessment ${assessmentId} (active -> completed) - status was not 'active'.`,
        );
      }
    });

    // Auto-expire backstop (code review fix, decision-needed item #2): a
    // session that misses the 30-second submit grace window never had any
    // path to a terminal state before this - sweep any session still
    // in_progress once the assessment has fully closed. ICT support's
    // force_submit_assessment_session (assessment-session-actions.ts) lets
    // a student's already-autosaved answers still be finalized before this
    // sweep runs, if they report the problem in time.
    await step.run("expire-stale-sessions", async () => {
      const supabase = createServiceRoleSupabaseClient();
      const { error } = await supabase.rpc("expire_stale_assessment_sessions", {
        p_tenant_id: tenantId,
        p_assessment_id: assessmentId,
      });
      if (error) {
        throw new Error(
          `expire_stale_assessment_sessions failed for assessment ${assessmentId}: ${error.message}`,
        );
      }
    });
  },
);
