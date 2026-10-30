import type {
  AdmissionPeriodAcceptingState,
  AdmissionPeriodStatus,
} from "@/features/admissions/period-constants";

// Mirrors the database helper `admission_period_accepting_state`; Story 9.3
// will reuse that SQL helper at the public route boundary where database time
// is authoritative. UI callers pair this read model with archiveAdmissionPeriod
// as the safe historical-removal action.
export type AdmissionPeriodRow = {
  id: string;
  tenantId: string;
  title: string;
  slug: string;
  status: AdmissionPeriodStatus;
  statusLabel: string;
  opensAt: string | null;
  closesAt: string | null;
  configuration: Record<string, unknown>;
  updatedAt: string;
  archivedAt: string | null;
  publicLinkPreview: string;
  acceptingState: AdmissionPeriodAcceptingState;
  applicantCount: number;
};

// Pure selection logic with no server dependency, so it can be imported
// directly by Client Components (e.g. AdmissionPeriodsWorkspace) without
// pulling `server-only` code into the browser bundle.
export function selectAdmissionPeriod(
  periods: AdmissionPeriodRow[],
  requestedId?: string | null,
) {
  const requested = requestedId
    ? periods.find((period) => period.id === requestedId)
    : undefined;
  if (requested) return requested;

  return (
    periods.find((period) => period.acceptingState.accepting) ??
    periods.find(
      (period) => period.status !== "archived" && period.applicantCount > 0,
    ) ??
    periods.find((period) => period.status !== "archived") ??
    periods[0] ??
    null
  );
}
