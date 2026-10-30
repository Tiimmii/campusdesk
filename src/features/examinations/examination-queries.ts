import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  fetchQuestionBanks,
  type QuestionBankRow,
} from "@/features/examinations/question-bank-list-query";
import {
  fetchAssessmentById,
  fetchAssessments,
  type AssessmentRow,
} from "@/features/examinations/assessment-list-query";
import {
  fetchAssessmentQuestions,
  fetchAssessmentTotalPoints,
  type AssessmentQuestionRow,
} from "@/features/examinations/assessment-question-list-query";

export async function listQuestionBanks(
  tenantId: string,
): Promise<QuestionBankRow[]> {
  const supabase = await createServerSupabaseClient();
  return fetchQuestionBanks(supabase, tenantId);
}

export async function listAssessments(
  tenantId: string,
): Promise<AssessmentRow[]> {
  const supabase = await createServerSupabaseClient();
  return fetchAssessments(supabase, tenantId);
}

export async function getAssessment(
  tenantId: string,
  assessmentId: string,
): Promise<AssessmentRow | null> {
  const supabase = await createServerSupabaseClient();
  return fetchAssessmentById(supabase, tenantId, assessmentId);
}

export async function listAssessmentQuestions(
  tenantId: string,
  assessmentId: string,
): Promise<AssessmentQuestionRow[]> {
  const supabase = await createServerSupabaseClient();
  return fetchAssessmentQuestions(supabase, tenantId, assessmentId);
}

export async function getAssessmentTotalPoints(
  tenantId: string,
  tenantSlug: string,
  assessmentId: string,
): Promise<number> {
  const supabase = await createServerSupabaseClient();
  return fetchAssessmentTotalPoints(
    supabase,
    tenantId,
    tenantSlug,
    assessmentId,
  );
}

// Server-rendered once on page load and passed down as props to the
// (client) workspace component's dialogs - mirrors
// finance-queries.ts's listFinanceAcademicOptions exactly. Unpaginated on
// purpose: these feed dropdown options, not a browsable listing.
export type ExaminationAcademicOptions = {
  subjects: { id: string; name: string }[];
  levels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
};

export async function listExaminationAcademicOptions(
  tenantId: string,
): Promise<ExaminationAcademicOptions> {
  const supabase = await createServerSupabaseClient();
  const [subjects, levels, departments] = await Promise.all([
    supabase
      .from("subjects")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .eq("status", "active")
      .order("name"),
    supabase
      .from("academic_levels")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("sequence"),
    supabase
      .from("departments")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("name"),
  ]);
  if (subjects.error || levels.error || departments.error) {
    throw new Error("EXAMINATION_ACADEMIC_OPTIONS_LIST_FAILED");
  }
  return {
    subjects: (subjects.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
    })),
    levels: (levels.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    departments: (departments.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
    })),
  };
}
