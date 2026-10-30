import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
type Client = ReturnType<typeof createBrowserSupabaseClient>;
export type AcademicOption = {
  id: string;
  name: string;
  status: string;
};
export type ConversionPlacementScope = Record<string, unknown>;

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
export type ApplicationDetail = {
  admissionPeriodId: string;
  prospectUpdatedAt: string;
  studentAccountRequirement: "required" | "optional" | "disabled";
  conversion: { id: string; studentId: string; createdAt: string } | null;
  conversionOptions: {
    levels: AcademicOption[];
    departments: AcademicOption[];
    requiresDepartment: boolean;
  };
  conversionConfigurationError: string | null;
  academicOptions: {
    sessions: AcademicOption[];
    terms: (AcademicOption & { sessionId: string })[];
    levels: AcademicOption[];
  };
  assessments: {
    id: string;
    title: string;
    status: string;
    scheduledAt: string | null;
    score: number | null;
    maximumScore: number | null;
    outcomeReference: string | null;
    source: string;
    createdAt: string;
    updatedAt: string;
    academicSessionId: string | null;
    academicSessionName: string | null;
    academicTermId: string | null;
    academicTermName: string | null;
    academicLevelId: string | null;
    academicLevelName: string | null;
    notes: string | null;
  }[];
  answers: { id: string; kind: string; value: string; label: string }[];
  missingItems: {
    id: string;
    label: string;
    kind: string;
    fieldKey: string | null;
  }[];
  guardians: {
    id: string;
    name: string;
    relationship: string;
    primary: boolean;
  }[];
  auditEvents: {
    id: string;
    action: string;
    outcome: string;
    occurredAt: string;
    previousValues: unknown;
    newValues: unknown;
    data: unknown;
  }[];
};

function sourceMetadataPeriodId(sourceMetadata: unknown) {
  if (!sourceMetadata || typeof sourceMetadata !== "object") return null;
  const value = (sourceMetadata as Record<string, unknown>).admission_period_id;
  return typeof value === "string" ? value : null;
}

function isPublicAdmissionsApplication(sourceMetadata: unknown) {
  return (
    sourceMetadata !== null &&
    typeof sourceMetadata === "object" &&
    (sourceMetadata as Record<string, unknown>).route ===
      "/api/public-admissions"
  );
}

export async function fetchApplicationDetail(
  supabase: Client,
  tenantId: string,
  prospectId: string,
  admissionPeriodId: string,
  canManage: boolean,
  canConvert: boolean,
  conversionScope: ConversionPlacementScope,
  canManageStudents: boolean,
): Promise<ApplicationDetail> {
  const academicOptionsPromise = canManage
    ? Promise.all([
        supabase
          .from("academic_sessions")
          .select("id,name,status")
          .eq("tenant_id", tenantId)
          .order("start_date", { ascending: false, nullsFirst: false }),
        supabase
          .from("academic_terms")
          .select("id,name,status,session_id")
          .eq("tenant_id", tenantId)
          .order("sequence"),
        supabase
          .from("academic_levels")
          .select("id,name,status")
          .eq("tenant_id", tenantId)
          .order("sequence"),
      ]).then(([sessions, terms, levels]) => {
        if (sessions.error || terms.error || levels.error)
          return { sessions: [], terms: [], levels: [] };
        return {
          sessions: (sessions.data ?? []) as AcademicOption[],
          terms: (
            (terms.data ?? []) as {
              id: string;
              name: string;
              status: string;
              session_id: string;
            }[]
          ).map((row) => ({
            id: row.id,
            name: row.name,
            status: row.status,
            sessionId: row.session_id,
          })),
          levels: (levels.data ?? []) as AcademicOption[],
        };
      })
    : Promise.resolve({ sessions: [], terms: [], levels: [] });
  const conversionOptionsPromise = canConvert
    ? Promise.all([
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
      ]).then(([levels, departments]) => {
        if (levels.error || departments.error)
          return {
            levels: [],
            departments: [],
            requiresDepartment: false,
            error: "Placement choices could not be loaded.",
          };
        const allLevels = (levels.data ?? []) as AcademicOption[];
        const allDepartments = (departments.data ?? []) as AcademicOption[];
        const levelIds = scopeIds(conversionScope, "academicLevelIds");
        const departmentIds = scopeIds(conversionScope, "departmentIds");
        const unrestricted = scopeIsUnrestricted(
          conversionScope,
          canManageStudents,
        );
        const hasDepartmentScope = departmentIds.length > 0;
        return {
          levels:
            unrestricted || hasDepartmentScope
              ? allLevels
              : allLevels.filter((option) => levelIds.includes(option.id)),
          departments: unrestricted
            ? allDepartments
            : allDepartments.filter((option) =>
                departmentIds.includes(option.id),
              ),
          requiresDepartment:
            !unrestricted && hasDepartmentScope && levelIds.length === 0,
          error: null,
        };
      })
    : Promise.resolve({
        levels: [],
        departments: [],
        requiresDepartment: false,
        error: null,
      });

  const [
    prospectResult,
    answersResult,
    requirementsResult,
    guardiansResult,
    auditResult,
    assessmentsResult,
    academicOptions,
    conversionResult,
    tenantResult,
    conversionOptions,
  ] = await Promise.all([
    supabase
      .from("prospects")
      .select(
        "updated_at,first_name,last_name,email,phone,date_of_birth,admission_period_id,source_metadata",
      )
      .eq("tenant_id", tenantId)
      .eq("id", prospectId)
      .single(),
    supabase
      .from("admissions_application_answers")
      .select("id, kind, value, requirement_id, admissions_requirements(label)")
      .eq("tenant_id", tenantId)
      .eq("prospect_id", prospectId)
      .or(
        `admission_period_id.eq.${admissionPeriodId},admission_period_id.is.null`,
      ),
    supabase
      .from("admissions_requirements")
      .select("id, kind, field_key, label")
      .eq("tenant_id", tenantId)
      .eq("admission_period_id", admissionPeriodId)
      .eq("status", "active")
      .eq("is_required", true),
    supabase
      .from("prospect_guardians")
      .select(
        "id, relationship_label, is_primary_contact, guardians(first_name,last_name)",
      )
      .eq("tenant_id", tenantId)
      .eq("prospect_id", prospectId),
    supabase
      .from("audit_events")
      .select(
        "id, action, outcome, occurred_at, previous_values, new_values, data",
      )
      .eq("tenant_id", tenantId)
      .eq("entity_type", "prospect")
      .eq("entity_id", prospectId)
      .order("occurred_at", { ascending: false })
      .limit(25),
    supabase
      .from("admissions_assessments")
      .select(
        "id,title,status,scheduled_at,score,maximum_score,outcome_reference,notes,source,created_at,updated_at,academic_session_id,academic_term_id,academic_level_id,academic_sessions(name,status),academic_terms(name,status),academic_levels(name,status)",
      )
      .eq("tenant_id", tenantId)
      .eq("prospect_id", prospectId)
      .or(
        `admission_period_id.eq.${admissionPeriodId},admission_period_id.is.null`,
      )
      .order("updated_at", { ascending: false }),
    academicOptionsPromise,
    canConvert
      ? supabase
          .from("admissions_conversions")
          .select("id,student_id,created_at")
          .eq("tenant_id", tenantId)
          .eq("prospect_id", prospectId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    canConvert
      ? supabase
          .from("tenants")
          .select("student_account_requirement")
          .eq("id", tenantId)
          .single()
      : Promise.resolve({
          data: { student_account_requirement: "disabled" },
          error: null,
        }),
    conversionOptionsPromise,
  ]);
  const prospect = prospectResult.data;
  const effectiveAdmissionPeriodId =
    prospect?.admission_period_id ??
    sourceMetadataPeriodId(prospect?.source_metadata);
  if (
    prospectResult.error ||
    !prospect ||
    !isPublicAdmissionsApplication(prospect.source_metadata) ||
    effectiveAdmissionPeriodId !== admissionPeriodId
  ) {
    throw new Error("ADMISSIONS_APPLICATION_DETAIL_PERIOD_MISMATCH");
  }
  if (
    answersResult.error ||
    requirementsResult.error ||
    guardiansResult.error ||
    auditResult.error ||
    assessmentsResult.error ||
    (canConvert && conversionResult.error)
  )
    throw new Error("ADMISSIONS_APPLICATION_DETAIL_FAILED");
  const rawAnswers = (answersResult.data ?? []) as unknown as {
    id: string;
    kind: string;
    value: string;
    requirement_id: string;
    admissions_requirements: { label: string } | null;
  }[];
  const answersByRequirement = new Map(
    rawAnswers.map((answer) => [answer.requirement_id, answer]),
  );
  const requirements = (requirementsResult.data ?? []) as {
    id: string;
    kind: string;
    field_key: string | null;
    label: string;
  }[];
  const fieldIsComplete = (fieldKey: string | null) => {
    if (fieldKey === "email") return Boolean(prospect.email?.trim());
    if (fieldKey === "phone") return Boolean(prospect.phone?.trim());
    if (fieldKey === "date_of_birth") return Boolean(prospect.date_of_birth);
    return false;
  };
  const conversionConfigurationError = canConvert
    ? tenantResult.error
      ? "Student account settings could not be loaded."
      : conversionOptions.error
        ? conversionOptions.error
        : conversionOptions.levels.length === 0
          ? "No active class or academic level is available."
          : null
    : null;
  return {
    admissionPeriodId,
    prospectUpdatedAt: prospect.updated_at,
    studentAccountRequirement: (["required", "optional", "disabled"].includes(
      tenantResult.data?.student_account_requirement ?? "",
    )
      ? tenantResult.data!.student_account_requirement
      : "required") as "required" | "optional" | "disabled",
    conversion: conversionResult.data
      ? {
          id: conversionResult.data.id,
          studentId: conversionResult.data.student_id,
          createdAt: conversionResult.data.created_at,
        }
      : null,
    conversionOptions: {
      levels: conversionOptions.levels,
      departments: conversionOptions.departments,
      requiresDepartment: conversionOptions.requiresDepartment,
    },
    conversionConfigurationError,
    academicOptions,
    assessments: (
      (assessmentsResult.data ?? []) as unknown as {
        id: string;
        title: string;
        status: string;
        scheduled_at: string | null;
        score: number | null;
        maximum_score: number | null;
        outcome_reference: string | null;
        source: string;
        created_at: string;
        updated_at: string;
        academic_session_id: string | null;
        academic_term_id: string | null;
        academic_level_id: string | null;
        notes: string | null;
        academic_sessions: { name: string; status: string } | null;
        academic_terms: { name: string; status: string } | null;
        academic_levels: { name: string; status: string } | null;
      }[]
    ).map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      scheduledAt: row.scheduled_at,
      score: row.score,
      maximumScore: row.maximum_score,
      outcomeReference: row.outcome_reference,
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      academicSessionId: row.academic_session_id,
      academicSessionName: row.academic_sessions?.name ?? null,
      academicTermId: row.academic_term_id,
      academicTermName: row.academic_terms?.name ?? null,
      academicLevelId: row.academic_level_id,
      academicLevelName: row.academic_levels?.name ?? null,
      notes: row.notes,
    })),
    answers: rawAnswers.map((answer) => ({
      id: answer.id,
      kind: answer.kind,
      value: answer.value,
      label: answer.admissions_requirements?.label ?? "Application response",
    })),
    missingItems: [
      ...(!prospect.first_name.trim()
        ? [
            {
              id: "core-first-name",
              label: "First name",
              kind: "core",
              fieldKey: "first_name",
            },
          ]
        : []),
      ...(!prospect.last_name.trim()
        ? [
            {
              id: "core-last-name",
              label: "Last name",
              kind: "core",
              fieldKey: "last_name",
            },
          ]
        : []),
      ...requirements
        .filter((requirement) =>
          requirement.kind === "field"
            ? !fieldIsComplete(requirement.field_key)
            : !answersByRequirement.get(requirement.id)?.value.trim(),
        )
        .map(({ id, label, kind, field_key }) => ({
          id,
          label,
          kind,
          fieldKey: field_key,
        })),
    ],
    guardians: (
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
      })),
    auditEvents: (
      (auditResult.data ?? []) as {
        id: string;
        action: string;
        outcome: string;
        occurred_at: string;
        previous_values: unknown;
        new_values: unknown;
        data: unknown;
      }[]
    ).map((row) => ({
      id: row.id,
      action: row.action,
      outcome: row.outcome,
      occurredAt: row.occurred_at,
      previousValues: row.previous_values,
      newValues: row.new_values,
      data: row.data,
    })),
  };
}
