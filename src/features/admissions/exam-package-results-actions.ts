"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import {
  authorizeMutation,
  mapAdmissionsExamRpcError,
} from "@/features/admissions/exam-action-helpers";
import {
  bulkSetProspectEligibilitySchema,
  getAdmissionsExamPackageResultsSchema,
} from "@/features/admissions/exam-package-results-schemas";

export type AdmissionsExamPackageResultRow = {
  prospectId: string;
  prospectName: string;
  admissionsExamId: string;
  examTitle: string;
  passingScore: number | null;
  // Null when the prospect hasn't started this exam's session yet
  // (get_admissions_exam_package_results left-joins the session).
  sessionId: string | null;
  sessionStatus: string | null;
  gradingStatus: string | null;
  score: number | null;
  maxScore: number | null;
  // Null means "not graded yet" or "no passing_score set" - never coerced
  // to false, so the UI can render a distinct neutral state instead of a
  // false "Fail".
  passed: boolean | null;
};

// Plain Server Action (not useActionState), mirroring
// listAdmissionsExamCandidateProspects's own shape - called directly from
// the results page's server component. No client-side refetch wiring here:
// get_admissions_exam_package_results is a security-definer RPC gated on
// admissions.exam.manage + both modules, not a plain table read, so it
// follows the Examinations grading queue's own server-fetch-once
// precedent rather than the app-wide "admin tables fetch via the browser
// client" convention that applies to direct table selects.
export async function getAdmissionsExamPackageResults(
  tenantId: string,
  tenantSlug: string,
  packageId: string,
): Promise<ActionResult<{ results: AdmissionsExamPackageResultRow[] }>> {
  const parsed = getAdmissionsExamPackageResultsSchema.safeParse({
    tenantId,
    tenantSlug,
    packageId,
  });
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error?.flatten().fieldErrors,
    });

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_admissions_exam_package_results",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_package_id: parsed.data.packageId,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam package"),
      error.message,
    );

  const rows = (data ?? []) as {
    prospect_id: string;
    prospect_name: string;
    admissions_exam_id: string;
    exam_title: string;
    passing_score: number | null;
    session_id: string | null;
    session_status: string | null;
    grading_status: string | null;
    score: number | null;
    max_score: number | null;
    passed: boolean | null;
  }[];

  return ok({
    results: rows.map((row) => ({
      prospectId: row.prospect_id,
      prospectName: row.prospect_name,
      admissionsExamId: row.admissions_exam_id,
      examTitle: row.exam_title,
      passingScore: row.passing_score,
      sessionId: row.session_id,
      sessionStatus: row.session_status,
      gradingStatus: row.grading_status,
      score: row.score,
      maxScore: row.max_score,
      passed: row.passed,
    })),
  });
}

// A plain, direct officer click from the results grid - nothing else in
// this codebase calls bulk_set_prospect_eligibility automatically (matches
// the migration's own confirmed design). Mirrors
// bulkUpdateApplicationDecisions's plain-object-input shape exactly.
export async function bulkSetProspectEligibility(
  tenantId: string,
  tenantSlug: string,
  prospectIds: string[],
  eligibilityStatus: string,
): Promise<ActionResult<{ updatedCount: number }>> {
  const parsed = bulkSetProspectEligibilitySchema.safeParse({
    tenantId,
    tenantSlug,
    prospectIds,
    eligibilityStatus,
  });
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors: parsed.error?.flatten().fieldErrors,
    });

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("bulk_set_prospect_eligibility", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_prospect_ids: parsed.data.prospectIds,
    p_eligibility_status: parsed.data.eligibilityStatus,
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "prospect"),
      error.message,
    );

  const rows = Array.isArray(data) ? data : [];
  return ok(
    { updatedCount: rows.length },
    `${rows.length} prospect${rows.length === 1 ? "" : "s"} updated.`,
  );
}
