// Client-safe (no "server-only" import), same reasoning as
// exam-list-query.ts.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type AdmissionsExamPackageRow = {
  id: string;
  tenantId: string;
  title: string;
  admissionPeriodId: string | null;
  admissionPeriodTitle: string | null;
  status: "active" | "archived";
  updatedAt: string;
  createdByProfileId: string | null;
  createdByDisplayName: string | null;
};

type AdmissionsExamPackageRawRow = {
  id: string;
  tenant_id: string;
  title: string;
  admission_period_id: string | null;
  status: "active" | "archived";
  updated_at: string;
  created_by_profile_id: string | null;
  admission_periods: { title: string } | null;
  user_profiles: { display_name: string } | null;
};

const ADMISSIONS_EXAM_PACKAGE_SELECT_COLUMNS =
  "id, tenant_id, title, admission_period_id, status, updated_at, created_by_profile_id, admission_periods(title), user_profiles(display_name)";

export async function fetchAdmissionsExamPackages(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<AdmissionsExamPackageRow[]> {
  const { data, error } = await supabase
    .from("admissions_exam_packages")
    .select(ADMISSIONS_EXAM_PACKAGE_SELECT_COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("ADMISSIONS_EXAM_PACKAGES_LIST_FAILED");
  return ((data ?? []) as unknown as AdmissionsExamPackageRawRow[]).map(
    (row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      title: row.title,
      admissionPeriodId: row.admission_period_id,
      admissionPeriodTitle: row.admission_periods?.title ?? null,
      status: row.status,
      updatedAt: row.updated_at,
      createdByProfileId: row.created_by_profile_id,
      createdByDisplayName: row.user_profiles?.display_name ?? null,
    }),
  );
}

export type AdmissionsExamPackageItemRow = {
  id: string;
  tenantId: string;
  packageId: string;
  admissionsExamId: string;
  sequence: number;
  examTitle: string;
  examStatus: string;
};

type AdmissionsExamPackageItemRawRow = {
  id: string;
  tenant_id: string;
  package_id: string;
  admissions_exam_id: string;
  sequence: number;
  admissions_exams: { title: string; status: string } | null;
};

export async function fetchAdmissionsExamPackageItems(
  supabase: SupabaseClientLike,
  tenantId: string,
  packageId: string,
): Promise<AdmissionsExamPackageItemRow[]> {
  const { data, error } = await supabase
    .from("admissions_exam_package_items")
    .select(
      "id, tenant_id, package_id, admissions_exam_id, sequence, admissions_exams(title, status)",
    )
    .eq("tenant_id", tenantId)
    .eq("package_id", packageId)
    .order("sequence");
  if (error) throw new Error("ADMISSIONS_EXAM_PACKAGE_ITEMS_LIST_FAILED");
  return ((data ?? []) as unknown as AdmissionsExamPackageItemRawRow[]).map(
    (row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      packageId: row.package_id,
      admissionsExamId: row.admissions_exam_id,
      sequence: row.sequence,
      examTitle: row.admissions_exams?.title ?? "Deleted exam",
      examStatus: row.admissions_exams?.status ?? "archived",
    }),
  );
}

export type AdmissionPeriodOption = {
  id: string;
  title: string;
};

// A lightweight {id, title} projection for the package create/edit dialogs'
// admission-period select - period-queries.ts's listAdmissionPeriods is
// server-only and computes far more (applicant counts, public link
// previews) than this dialog needs.
export async function fetchAdmissionPeriodOptions(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<AdmissionPeriodOption[]> {
  const { data, error } = await supabase
    .from("admission_periods")
    .select("id, title")
    .eq("tenant_id", tenantId)
    .order("title");
  if (error) throw new Error("ADMISSION_PERIOD_OPTIONS_LIST_FAILED");
  return (data ?? []) as AdmissionPeriodOption[];
}
