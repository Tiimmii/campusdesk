import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { mapExaminationRpcError } from "@/features/examinations/examination-action-helpers";

export type AssessmentPerformanceRow = {
  assessmentId: string;
  assessmentTitle: string;
  subjectName: string;
  academicLevelName: string | null;
  departmentName: string | null;
  status: string;
  published: boolean;
  submittedCount: number;
  gradedCount: number;
  averageScore: number | null;
  maxPossibleScore: number;
  averagePercentage: number | null;
  passRate: number | null;
  reviewStatus: string;
  createdByProfileId: string | null;
  createdByDisplayName: string | null;
};

// Staff-facing, gated by examinations.assessment.read + has_assessment_
// scope (000064) - reuses the existing .read permission rather than a new
// one (Resolved Decision 1). Pure read, no mutation, so uses the normal
// authenticated client, not service_role.
export async function getAssessmentPerformanceOverview(
  tenantId: string,
  tenantSlug: string,
): Promise<ActionResult<{ rows: AssessmentPerformanceRow[] }>> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_assessment_performance_overview",
    {
      p_tenant_id: tenantId,
      p_tenant_slug: tenantSlug,
    },
  );
  if (error)
    return attachDebugDetail(
      mapExaminationRpcError(error.message, "assessment"),
      error.message,
    );

  const rows = (data ?? []) as {
    assessment_id: string;
    assessment_title: string;
    subject_name: string;
    academic_level_name: string | null;
    department_name: string | null;
    status: string;
    published: boolean;
    submitted_count: number;
    graded_count: number;
    average_score: number | string | null;
    max_possible_score: number | string;
    average_percentage: number | string | null;
    pass_rate: number | string | null;
    review_status: string;
    created_by_profile_id: string | null;
    created_by_display_name: string | null;
  }[];

  // Postgres `numeric` columns arrive over PostgREST as strings, not
  // numbers - mirrors fetchAssessmentTotalPoints' identical Number(...)
  // coercion for the same reason (get_assessment_total_points also returns
  // a numeric total_points column).
  const toNumberOrNull = (value: number | string | null): number | null =>
    value == null ? null : Number(value);

  return ok({
    rows: rows.map((row) => ({
      assessmentId: row.assessment_id,
      assessmentTitle: row.assessment_title,
      subjectName: row.subject_name,
      academicLevelName: row.academic_level_name,
      departmentName: row.department_name,
      status: row.status,
      published: row.published,
      submittedCount: row.submitted_count,
      gradedCount: row.graded_count,
      averageScore: toNumberOrNull(row.average_score),
      maxPossibleScore: Number(row.max_possible_score),
      averagePercentage: toNumberOrNull(row.average_percentage),
      passRate: toNumberOrNull(row.pass_rate),
      reviewStatus: row.review_status,
      createdByProfileId: row.created_by_profile_id,
      createdByDisplayName: row.created_by_display_name,
    })),
  });
}
