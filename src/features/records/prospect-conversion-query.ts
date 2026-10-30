// Deliberately NOT reusing admissions/application-detail-query.ts's
// fetchApplicationDetail - that function is coupled to an admission period
// (throws ADMISSIONS_APPLICATION_DETAIL_PERIOD_MISMATCH if the prospect's
// period doesn't match) and most Records-created prospects have no period
// at all. This is the smaller, period-independent subset actually needed
// to render ProspectConversionDialog from Records: placement options,
// account requirement, and this prospect's existing guardian links.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { AcademicOption } from "@/features/admissions/application-detail-query";

type Client = ReturnType<typeof createBrowserSupabaseClient>;
type ConversionPlacementScope = Record<string, unknown>;

function scopeIds(scope: ConversionPlacementScope, key: string) {
  const value = scope[key];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function scopeIsUnrestricted(
  scope: ConversionPlacementScope,
  canManageStudents: boolean,
) {
  return (
    canManageStudents ||
    (scope as unknown) === "*" ||
    scope.academicLevelIds === true ||
    scope.departmentIds === true ||
    scope.academicLevelIds === "*" ||
    scope.departmentIds === "*"
  );
}

export type ProspectConversionOptions = {
  levels: AcademicOption[];
  departments: AcademicOption[];
  requiresDepartment: boolean;
  studentAccountRequirement: "required" | "optional" | "disabled";
  guardians: {
    id: string;
    name: string;
    relationship: string;
    primary: boolean;
  }[];
};

export async function fetchProspectConversionOptions(
  supabase: Client,
  tenantId: string,
  prospectId: string,
  conversionScope: ConversionPlacementScope,
  canManageStudents: boolean,
): Promise<ProspectConversionOptions> {
  const [levelsResult, departmentsResult, tenantResult, guardiansResult] =
    await Promise.all([
      supabase
        .from("academic_levels")
        .select("id,name,status")
        .eq("tenant_id", tenantId)
        .eq("status", "active")
        .order("sequence"),
      supabase
        .from("departments")
        .select("id,name,status")
        .eq("tenant_id", tenantId)
        .eq("status", "active")
        .order("name"),
      supabase
        .from("tenants")
        .select("student_account_requirement")
        .eq("id", tenantId)
        .single(),
      supabase
        .from("prospect_guardians")
        .select(
          "id, relationship_label, is_primary_contact, guardians(first_name,last_name)",
        )
        .eq("tenant_id", tenantId)
        .eq("prospect_id", prospectId),
    ]);

  const allLevels = (levelsResult.data ?? []) as AcademicOption[];
  const allDepartments = (departmentsResult.data ?? []) as AcademicOption[];
  const levelIds = scopeIds(conversionScope, "academicLevelIds");
  const departmentIds = scopeIds(conversionScope, "departmentIds");
  const unrestricted = scopeIsUnrestricted(conversionScope, canManageStudents);
  const hasDepartmentScope = departmentIds.length > 0;

  const studentAccountRequirement = (
    ["required", "optional", "disabled"].includes(
      tenantResult.data?.student_account_requirement ?? "",
    )
      ? tenantResult.data!.student_account_requirement
      : "disabled"
  ) as "required" | "optional" | "disabled";

  const guardians = (
    (guardiansResult.data ?? []) as unknown as {
      id: string;
      relationship_label: string;
      is_primary_contact: boolean;
      guardians: { first_name: string; last_name: string } | null;
    }[]
  )
    .filter((row) => row.guardians)
    .map((row) => ({
      id: row.id,
      name: `${row.guardians!.first_name} ${row.guardians!.last_name}`,
      relationship: row.relationship_label,
      primary: row.is_primary_contact,
    }));

  return {
    levels:
      unrestricted || hasDepartmentScope
        ? allLevels
        : allLevels.filter((option) => levelIds.includes(option.id)),
    departments: unrestricted
      ? allDepartments
      : allDepartments.filter((option) => departmentIds.includes(option.id)),
    requiresDepartment:
      !unrestricted && hasDepartmentScope && levelIds.length === 0,
    studentAccountRequirement,
    guardians,
  };
}
