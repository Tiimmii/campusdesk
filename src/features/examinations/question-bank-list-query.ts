// Client-safe (no "server-only" import) so the question bank workspace (a
// Client Component) can fetch and refetch after mutations via the browser
// Supabase client, mirroring finance-list-query.ts's exact pattern.
// Unpaginated on purpose - a tenant's question bank count is expected to be
// small, matching fee_categories/payment_categories' own precedent
// (Resolved Decision 13: plain RLS-gated selects, not a list RPC).
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type QuestionBankRow = {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  subjectId: string;
  subjectName: string;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: "active" | "archived";
  updatedAt: string;
  createdByProfileId: string | null;
  createdByDisplayName: string | null;
};

type QuestionBankRawRow = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  subject_id: string;
  academic_level_id: string | null;
  department_id: string | null;
  status: "active" | "archived";
  updated_at: string;
  created_by_profile_id: string | null;
  subjects: { name: string } | null;
  academic_levels: { name: string } | null;
  departments: { name: string } | null;
  user_profiles: { display_name: string } | null;
};

export async function fetchQuestionBanks(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<QuestionBankRow[]> {
  const { data, error } = await supabase
    .from("question_banks")
    .select(
      "id, tenant_id, name, description, subject_id, academic_level_id, department_id, status, updated_at, created_by_profile_id, subjects(name), academic_levels(name), departments(name), user_profiles(display_name)",
    )
    .eq("tenant_id", tenantId)
    .order("name");
  if (error) throw new Error("EXAMINATION_QUESTION_BANKS_LIST_FAILED");
  return ((data ?? []) as unknown as QuestionBankRawRow[]).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    description: row.description,
    subjectId: row.subject_id,
    subjectName: row.subjects?.name ?? "Unknown subject",
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_levels?.name ?? null,
    departmentId: row.department_id,
    departmentName: row.departments?.name ?? null,
    status: row.status,
    updatedAt: row.updated_at,
    createdByProfileId: row.created_by_profile_id,
    createdByDisplayName: row.user_profiles?.display_name ?? null,
  }));
}
