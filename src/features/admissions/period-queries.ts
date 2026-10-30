import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  admissionPeriodPublicPath,
  ADMISSION_PERIOD_STATUS_LABELS,
  deriveAdmissionPeriodAcceptingState,
  type AdmissionPeriodStatus,
} from "@/features/admissions/period-constants";
import type { AdmissionPeriodRow } from "@/features/admissions/period-selection";

// AdmissionPeriodRow and selectAdmissionPeriod live in period-selection.ts
// (no server-only dependency) so Client Components such as
// AdmissionPeriodsWorkspace can import the pure selection logic without
// pulling this server-only module into the browser bundle. This module
// mirrors the database helper `admission_period_accepting_state` in
// deriveAdmissionPeriodAcceptingState below; Story 9.3 reuses that SQL
// helper at the public route boundary where database time is authoritative.
// UI callers pair this read model with archiveAdmissionPeriod as the safe
// historical-removal action.
export type { AdmissionPeriodRow } from "@/features/admissions/period-selection";
export { selectAdmissionPeriod } from "@/features/admissions/period-selection";

type AdmissionPeriodDbRow = {
  id: string;
  tenant_id: string;
  title: string;
  slug: string;
  status: AdmissionPeriodStatus;
  opens_at: string | null;
  closes_at: string | null;
  configuration: Record<string, unknown> | null;
  updated_at: string;
  archived_at: string | null;
};

type CountRow = {
  admission_period_id: string | null;
  source_metadata: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function periodApplicantCount(input: {
  period: AdmissionPeriodDbRow;
  periodIdsFromMetadata: CountRow[];
  legacyPublicAdmissionsCount: number;
}) {
  const metadataLinkedCount = input.periodIdsFromMetadata.filter(
    (row) => row.admission_period_id === input.period.id,
  ).length;

  const configuration = input.period.configuration;
  if (configuration?.backfill === true) {
    return metadataLinkedCount + input.legacyPublicAdmissionsCount;
  }

  return metadataLinkedCount;
}

export async function listAdmissionPeriods(input: {
  tenantId: string;
  tenantSlug: string;
}): Promise<AdmissionPeriodRow[]> {
  const supabase = await createServerSupabaseClient();

  const [
    { data: periods, error: periodsError },
    { data: prospects, error: prospectsError },
  ] = await Promise.all([
    supabase
      .from("admission_periods")
      .select(
        "id, tenant_id, title, slug, status, opens_at, closes_at, configuration, updated_at, archived_at",
      )
      .eq("tenant_id", input.tenantId)
      .order("opens_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("prospects")
      .select("admission_period_id, source_metadata")
      .eq("tenant_id", input.tenantId)
      .eq("source_metadata->>route", "/api/public-admissions"),
  ]);

  if (periodsError) {
    throw new Error("ADMISSION_PERIODS_LIST_FAILED");
  }
  if (prospectsError) {
    throw new Error("ADMISSION_PERIODS_APPLICANT_COUNT_FAILED");
  }

  const countRows = (prospects ?? []).map((row): CountRow => {
    const metadata = isRecord(row.source_metadata) ? row.source_metadata : {};
    const firstClassAdmissionPeriodId =
      typeof row.admission_period_id === "string"
        ? row.admission_period_id
        : null;
    const metadataAdmissionPeriodId = metadata.admission_period_id;
    return {
      admission_period_id:
        firstClassAdmissionPeriodId ??
        (typeof metadataAdmissionPeriodId === "string"
          ? metadataAdmissionPeriodId
          : null),
      source_metadata: metadata,
    };
  });
  const legacyPublicAdmissionsCount = countRows.filter(
    (row) => row.admission_period_id === null,
  ).length;

  return ((periods ?? []) as AdmissionPeriodDbRow[]).map((period) => ({
    id: period.id,
    tenantId: period.tenant_id,
    title: period.title,
    slug: period.slug,
    status: period.status,
    statusLabel: ADMISSION_PERIOD_STATUS_LABELS[period.status],
    opensAt: period.opens_at,
    closesAt: period.closes_at,
    configuration: period.configuration ?? {},
    updatedAt: period.updated_at,
    archivedAt: period.archived_at,
    publicLinkPreview: admissionPeriodPublicPath({
      tenantSlug: input.tenantSlug,
      periodSlug: period.slug,
    }),
    acceptingState: deriveAdmissionPeriodAcceptingState({
      status: period.status,
      opensAt: period.opens_at,
      closesAt: period.closes_at,
    }),
    applicantCount: periodApplicantCount({
      period,
      periodIdsFromMetadata: countRows,
      legacyPublicAdmissionsCount,
    }),
  }));
}
