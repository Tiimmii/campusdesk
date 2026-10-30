import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { ApplicationListParams } from "@/features/admissions/application-filters";

type Client = ReturnType<typeof createBrowserSupabaseClient>;
export type ApplicationRow = {
  id: string;
  admissionPeriodId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  status: string;
  eligibilityStatus: string;
  requiredCount: number;
  answeredRequiredCount: number;
  missingRequiredCount: number;
  assessmentStates: string[];
};
export type ApplicationListResult = {
  rows: ApplicationRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};
type Raw = {
  prospect_id: string;
  admission_period_id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  date_of_birth: string | null;
  status: string;
  eligibility_status: string;
  required_count: number;
  answered_required_count: number;
  missing_required_count: number;
  assessment_states: string[];
};

export async function fetchApplicationList(
  supabase: Client,
  tenantId: string,
  admissionPeriodId: string,
  params: ApplicationListParams,
): Promise<ApplicationListResult> {
  const from = (params.page - 1) * params.pageSize;
  const search = params.search
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let query = supabase
    .from("admissions_application_completeness")
    .select(
      "prospect_id, admission_period_id, first_name, last_name, email, phone, date_of_birth, status, eligibility_status, required_count, answered_required_count, missing_required_count, assessment_states",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    .eq("admission_period_id", admissionPeriodId)
    .range(from, from + params.pageSize - 1);
  query =
    params.sort === "alphabetical"
      ? query.order("last_name").order("first_name")
      : query.order("created_at", { ascending: false });
  if (params.status !== "all") query = query.eq("status", params.status);
  if (params.eligibility !== "all")
    query = query.eq("eligibility_status", params.eligibility);
  if (params.missingFields === "missing")
    query = query.gt("missing_required_count", 0);
  if (params.missingFields === "complete")
    query = query.eq("missing_required_count", 0);
  if (params.assessmentState !== "all")
    query = query.contains("assessment_states", [params.assessmentState]);
  if (
    ["accepted", "waitlisted", "rejected", "converted"].includes(
      params.decisionState,
    )
  )
    query = query.eq("status", params.decisionState);
  if (params.decisionState === "undecided")
    query = query.not(
      "status",
      "in",
      "(accepted,waitlisted,rejected,converted)",
    );
  if (search)
    query = query.or(
      `first_name.ilike.%${search}%,last_name.ilike.%${search}%,email.ilike.%${search}%`,
    );
  const { data, count, error } = await query;
  if (error) throw new Error("ADMISSIONS_APPLICATION_LIST_FAILED");
  const rows = ((data ?? []) as Raw[]).map((row) => ({
    id: row.prospect_id,
    admissionPeriodId: row.admission_period_id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    dateOfBirth: row.date_of_birth,
    status: row.status,
    eligibilityStatus: row.eligibility_status,
    requiredCount: row.required_count,
    answeredRequiredCount: row.answered_required_count,
    missingRequiredCount: row.missing_required_count,
    assessmentStates: row.assessment_states,
  }));
  return {
    rows,
    totalCount: count ?? 0,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
  };
}
