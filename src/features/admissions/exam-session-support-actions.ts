"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { mapAdmissionsExamRpcError } from "@/features/admissions/exam-action-helpers";

// Staff-facing session recovery for admissions exams - mirrors
// assessment-session-actions.ts's own support-view section
// (list_assessment_sessions_for_support/force_submit_assessment_session/
// grant_assessment_session_retake) exactly. Unlike those, every RPC here
// runs on the caller's own authenticated client (createServerSupabaseClient),
// never service-role - these are staff actions gated by
// resolve_admissions_exam_actor, not participant-facing.

export type AdmissionsExamSessionSupportView = {
  id: string;
  admissionsExamId: string;
  prospectId: string;
  prospectName: string;
  status: string;
  startedAt: string | null;
  submittedAt: string | null;
  lastSeenAt: string | null;
  exitedAt: string | null;
  expectedEndsAt: string | null;
  attemptNumber: number;
  supersededAt: string | null;
};

export async function listAdmissionsExamSessionsForSupport(
  tenantId: string,
  tenantSlug: string,
  admissionsExamId: string,
): Promise<ActionResult<{ sessions: AdmissionsExamSessionSupportView[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_admissions_exam_sessions_for_support",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_admissions_exam_id: admissionsExamId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const rows = (data ?? []) as {
    id: string;
    admissions_exam_id: string;
    prospect_id: string;
    prospect_name: string;
    status: string;
    started_at: string | null;
    submitted_at: string | null;
    last_seen_at: string | null;
    exited_at: string | null;
    expected_ends_at: string | null;
    attempt_number: number;
    superseded_at: string | null;
  }[];

  return ok({
    sessions: rows.map((row) => ({
      id: row.id,
      admissionsExamId: row.admissions_exam_id,
      prospectId: row.prospect_id,
      prospectName: row.prospect_name,
      status: row.status,
      startedAt: row.started_at,
      submittedAt: row.submitted_at,
      lastSeenAt: row.last_seen_at,
      exitedAt: row.exited_at,
      expectedEndsAt: row.expected_ends_at,
      attemptNumber: row.attempt_number,
      supersededAt: row.superseded_at,
    })),
  });
}

// Mirrors forceSubmitAssessmentSession's exact best-effort auto-grade
// follow-up: force-submit itself runs on the caller's authenticated client
// (needs resolve_admissions_exam_actor), but auto_grade_admissions_exam_
// session_answers is service_role-only (system-triggered), so it needs its
// own separate client. A grading failure here must never fail the submit
// itself, which already succeeded.
export async function forceSubmitAdmissionsExamSession(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<{ id: string; status: string }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "force_submit_admissions_exam_session",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_session_id: sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail("INTERNAL_ERROR", "The exam session could not be submitted.");

  const serviceRoleSupabase = createServiceRoleSupabaseClient();
  const { error: gradingError } = await serviceRoleSupabase.rpc(
    "auto_grade_admissions_exam_session_answers",
    { p_tenant_id: tenantId, p_session_id: row.id },
  );
  if (gradingError) {
    console.error(
      "auto_grade_admissions_exam_session_answers failed after force-submit:",
      gradingError.message,
    );
  }

  return ok(
    { id: row.id, status: row.status },
    "Exam session was force-submitted.",
  );
}

export async function grantAdmissionsExamSessionRetake(
  tenantId: string,
  tenantSlug: string,
  sessionId: string,
): Promise<ActionResult<{ id: string; attemptNumber: number }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "grant_admissions_exam_session_retake",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_session_id: sessionId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam session"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail("INTERNAL_ERROR", "The retake could not be granted.");

  return ok(
    { id: row.id, attemptNumber: row.attempt_number },
    "Retake granted. The prospect can start a new attempt.",
  );
}
