"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { mapExaminationRpcError } from "@/features/examinations/examination-action-helpers";
import { triggerPendingNotificationEmails } from "@/features/notifications/trigger";

// Staff-facing, gated by examinations.assessment.publish + has_assessment_
// scope (000063) - the actual "approval gate" AC1/AC2 describe: granted to
// school_administrator only, distinct from examinations.assessment.grade.
export async function publishAssessmentResults(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
): Promise<
  ActionResult<{
    id: string;
    resultsPublishedAt: string;
    publishedCount: number;
  }>
> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("publish_assessment_results", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
    p_assessment_id: assessmentId,
  });
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id)
    return fail(
      "INTERNAL_ERROR",
      "This assessment's results could not be published.",
    );

  // s14-4: publish_assessment_results (000139) already created every
  // student's in-app notification row inside its own transaction - this
  // just finds and sends the email half.
  await triggerPendingNotificationEmails(
    supabase,
    tenantId,
    "examination",
    row.id,
  );

  return ok(
    {
      id: row.id,
      resultsPublishedAt: row.results_published_at,
      publishedCount: row.published_count,
    },
    "Results published.",
  );
}

export type PublishedAssessmentResultQuestion = {
  assessmentQuestionId: string;
  sequence: number;
  type: "single_choice" | "multiple_choice" | "true_false" | "short_answer";
  prompt: string;
  options: { id: string; text: string; mediaPath?: string }[] | null;
  answer: string | boolean | string[] | null;
  score: number | null;
  feedback: string | null;
};

export type PublishedAssessmentResult = {
  sessionId: string;
  assessmentTitle: string;
  status: string;
  totalScore: number | null;
  maxPossibleScore: number;
  passingScore: number | null;
  submittedAt: string | null;
  questions: PublishedAssessmentResultQuestion[];
};

// Student-facing - resolves the caller's own auth.uid() -> student_accounts
// row inside the RPC itself, so this must use the normal authenticated
// client (createServerSupabaseClient), not service_role - there is a real
// Supabase Auth session here (unlike 7.3's access-code path, which has
// none at all).
export async function getPublishedAssessmentResult(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
): Promise<ActionResult<PublishedAssessmentResult>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_published_assessment_result",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
      p_assessment_id: assessmentId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "result"),
      error.message,
    );

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return fail("VALIDATION_FAILED", "This result is not available.");

  return ok({
    sessionId: row.session_id,
    assessmentTitle: row.assessment_title,
    status: row.status,
    totalScore: row.total_score,
    maxPossibleScore: row.max_possible_score,
    passingScore: row.passing_score,
    submittedAt: row.submitted_at,
    questions: (row.questions ?? []) as PublishedAssessmentResultQuestion[],
  });
}

export type PublishedAssessmentResultSummary = {
  assessmentId: string;
  assessmentTitle: string;
  totalScore: number | null;
  maxPossibleScore: number;
  passingScore: number | null;
  submittedAt: string | null;
  resultsPublishedAt: string;
};

// Student-facing list, browsable counterpart to getPublishedAssessmentResult
// - a student needs to see which assessments have a result before they'd
// have any way to already know a specific assessment id.
export async function listPublishedAssessmentResults(
  tenantId: string,
  tenantSlug: string,
): Promise<ActionResult<{ results: PublishedAssessmentResultSummary[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_published_assessment_results",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "result"),
      error.message,
    );

  const rows = (data ?? []) as {
    assessment_id: string;
    assessment_title: string;
    total_score: number | null;
    max_possible_score: number;
    passing_score: number | null;
    submitted_at: string | null;
    results_published_at: string;
  }[];

  return ok({
    results: rows.map((row) => ({
      assessmentId: row.assessment_id,
      assessmentTitle: row.assessment_title,
      totalScore: row.total_score,
      maxPossibleScore: row.max_possible_score,
      passingScore: row.passing_score,
      submittedAt: row.submitted_at,
      resultsPublishedAt: row.results_published_at,
    })),
  });
}
