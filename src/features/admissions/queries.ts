import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  admissionPeriodPublicPath,
  ADMISSION_PERIOD_STATUS_LABELS,
  type AdmissionPeriodStatus,
} from "@/features/admissions/period-constants";

export type AdmissionsRequirementRow = {
  id: string;
  admissionPeriodId: string;
  kind: "field" | "document" | "question";
  fieldKey: "email" | "phone" | "date_of_birth" | null;
  label: string;
  helperText: string | null;
  isRequired: boolean;
  sequence: number;
};

export type AdmissionsRequirementPeriodOption = {
  id: string;
  title: string;
  slug: string;
  status: AdmissionPeriodStatus;
  statusLabel: string;
  opensAt: string | null;
  closesAt: string | null;
  publicLinkPreview: string;
  requirementsCount: number;
  requirementsInitialized: boolean;
  requirementsInitializationMode: string | null;
};

export type AdmissionRequirementPeriodSelection = {
  selectedPeriod: AdmissionsRequirementPeriodOption | null;
  availableSourcePeriods: AdmissionsRequirementPeriodOption[];
  invalidRequestedPeriod: boolean;
};

type AdmissionPeriodOptionDbRow = {
  id: string;
  title: string;
  slug: string;
  status: AdmissionPeriodStatus;
  opens_at: string | null;
  closes_at: string | null;
  configuration: Record<string, unknown> | null;
};

type RequirementCountDbRow = {
  admission_period_id: string | null;
};

const PERIOD_SELECTION_PRIORITY: Record<AdmissionPeriodStatus, number> = {
  open: 0,
  scheduled: 1,
  draft: 2,
  closed: 3,
  archived: 4,
};

function readRequirementInitialization(
  configuration: Record<string, unknown> | null,
) {
  const mode = configuration?.requirementsInitializationMode;
  const initializedAt = configuration?.requirementsInitializedAt;
  return {
    initializedFromConfiguration:
      typeof initializedAt === "string" && initializedAt.length > 0,
    mode: typeof mode === "string" && mode.length > 0 ? mode : null,
  };
}

// Server-rendered initial load only - this is a short, admin-curated
// configuration list (a handful of rows per tenant at most), not a
// searchable/paginated large table, so it does not follow the client-side
// browser-fetch pattern the records-domain tables use.
export async function listAdmissionsRequirements(input: {
  tenantId: string;
  admissionPeriodId: string;
}): Promise<AdmissionsRequirementRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("admissions_requirements")
    .select(
      "id, admission_period_id, kind, field_key, label, helper_text, is_required, sequence",
    )
    .eq("tenant_id", input.tenantId)
    .eq("admission_period_id", input.admissionPeriodId)
    .eq("status", "active")
    .order("sequence", { ascending: true });

  if (error) {
    throw new Error("ADMISSIONS_REQUIREMENTS_LIST_FAILED");
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    admissionPeriodId: row.admission_period_id,
    kind: row.kind,
    fieldKey: row.field_key,
    label: row.label,
    helperText: row.helper_text,
    isRequired: row.is_required,
    sequence: row.sequence,
  }));
}

export async function listAdmissionRequirementPeriodOptions(input: {
  tenantId: string;
  tenantSlug: string;
}): Promise<AdmissionsRequirementPeriodOption[]> {
  const supabase = await createServerSupabaseClient();
  const [
    { data: periods, error: periodsError },
    { data: requirements, error: requirementsError },
  ] = await Promise.all([
    supabase
      .from("admission_periods")
      .select("id, title, slug, status, opens_at, closes_at, configuration")
      .eq("tenant_id", input.tenantId)
      .order("status", { ascending: true })
      .order("opens_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("admissions_requirements")
      .select("admission_period_id")
      .eq("tenant_id", input.tenantId)
      .eq("status", "active"),
  ]);

  if (periodsError) {
    throw new Error("ADMISSION_REQUIREMENT_PERIODS_LIST_FAILED");
  }
  if (requirementsError) {
    throw new Error("ADMISSION_REQUIREMENT_PERIOD_COUNTS_FAILED");
  }

  const counts = new Map<string, number>();
  for (const row of (requirements ?? []) as RequirementCountDbRow[]) {
    if (!row.admission_period_id) continue;
    counts.set(
      row.admission_period_id,
      (counts.get(row.admission_period_id) ?? 0) + 1,
    );
  }

  return ((periods ?? []) as AdmissionPeriodOptionDbRow[])
    .map((period) => {
      const requirementsCount = counts.get(period.id) ?? 0;
      const initialization = readRequirementInitialization(
        period.configuration,
      );
      return {
        id: period.id,
        title: period.title,
        slug: period.slug,
        status: period.status,
        statusLabel: ADMISSION_PERIOD_STATUS_LABELS[period.status],
        opensAt: period.opens_at,
        closesAt: period.closes_at,
        publicLinkPreview: admissionPeriodPublicPath({
          tenantSlug: input.tenantSlug,
          periodSlug: period.slug,
        }),
        requirementsCount,
        requirementsInitialized:
          initialization.initializedFromConfiguration || requirementsCount > 0,
        requirementsInitializationMode: initialization.mode,
      };
    })
    .sort((left, right) => {
      const priority =
        PERIOD_SELECTION_PRIORITY[left.status] -
        PERIOD_SELECTION_PRIORITY[right.status];
      if (priority !== 0) return priority;
      if (left.slug === "current-admissions") return -1;
      if (right.slug === "current-admissions") return 1;
      return left.title.localeCompare(right.title);
    });
}

export async function getPublicAdmissionPeriodRequirements(input: {
  tenantId: string;
  admissionPeriodId: string;
}): Promise<AdmissionsRequirementRow[]> {
  return listAdmissionsRequirements(input);
}

export function resolveAdmissionRequirementPeriodSelection(input: {
  periods: AdmissionsRequirementPeriodOption[];
  requestedPeriodId: string | null | undefined;
}): AdmissionRequirementPeriodSelection {
  const requestedPeriodId = input.requestedPeriodId?.trim();
  const requestedPeriod = requestedPeriodId
    ? input.periods.find((period) => period.id === requestedPeriodId)
    : null;
  const selectedPeriod =
    requestedPeriod ??
    input.periods.find(
      (period) =>
        period.status === "open" && period.slug === "current-admissions",
    ) ??
    input.periods.find((period) => period.status === "open") ??
    input.periods[0] ??
    null;
  const availableSourcePeriods = selectedPeriod
    ? input.periods.filter(
        (period) =>
          period.id !== selectedPeriod.id && period.requirementsCount > 0,
      )
    : [];

  return {
    selectedPeriod,
    availableSourcePeriods,
    invalidRequestedPeriod: Boolean(requestedPeriodId && !requestedPeriod),
  };
}
