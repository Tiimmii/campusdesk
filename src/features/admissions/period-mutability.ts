import { fail } from "@/lib/errors/action-result";
import type { createServerSupabaseClient } from "@/lib/supabase/server";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPublicAdmissionsApplication(sourceMetadata: unknown) {
  return (
    sourceMetadata !== null &&
    typeof sourceMetadata === "object" &&
    (sourceMetadata as Record<string, unknown>).route ===
      "/api/public-admissions"
  );
}

export function metadataPeriodId(sourceMetadata: unknown) {
  if (!sourceMetadata || typeof sourceMetadata !== "object") return null;
  const value = (sourceMetadata as Record<string, unknown>).admission_period_id;
  return typeof value === "string" && UUID_PATTERN.test(value) ? value : null;
}

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

type PeriodMutabilityResult =
  | { ok: true }
  | { ok: false; code: "NOT_FOUND" | "ADMISSION_PERIOD_READ_ONLY" };

/**
 * Resolves the prospect's effective Admission Period (first-class lineage,
 * falling back to legacy source_metadata) and rejects when that period is
 * closed/archived. Every server-side mutation reachable for a prospect
 * (decision, assessment, conversion) must call this immediately before its
 * write so a period closing mid-session cannot be raced past a stale check,
 * and so the check cannot be bypassed by a forged/direct action call that
 * skips the review UI's disabled controls.
 *
 * `allowAcceptedProspectConversion` is a narrow carve-out for
 * `convertProspect` only (Story 9.5 / epics.md Story 5.5 AC: "closed blocks
 * new submissions, not administrative completion"). When set, a closed or
 * archived period no longer blocks the mutation, but only if the prospect's
 * current status is exactly "accepted" — every other status still gets the
 * historical read-only rejection. Do not pass this flag from any mutation
 * other than conversion.
 */
export async function assertProspectPeriodMutable(input: {
  supabase: SupabaseClient;
  tenantId: string;
  prospectId: string;
  allowAcceptedProspectConversion?: boolean;
}): Promise<PeriodMutabilityResult> {
  const { data: prospect, error } = await input.supabase
    .from("prospects")
    .select("status,admission_period_id,source_metadata")
    .eq("tenant_id", input.tenantId)
    .eq("id", input.prospectId)
    .single();
  if (error || !prospect) return { ok: false, code: "NOT_FOUND" };
  const effectivePeriodId =
    prospect.admission_period_id ?? metadataPeriodId(prospect.source_metadata);
  if (!effectivePeriodId) return { ok: true };
  const { data: period, error: periodError } = await input.supabase
    .from("admission_periods")
    .select("status")
    .eq("tenant_id", input.tenantId)
    .eq("id", effectivePeriodId)
    .single();
  if (periodError || !period) return { ok: true };
  if (period.status === "closed" || period.status === "archived") {
    if (
      input.allowAcceptedProspectConversion &&
      prospect.status === "accepted"
    ) {
      return { ok: true };
    }
    return { ok: false, code: "ADMISSION_PERIOD_READ_ONLY" };
  }
  return { ok: true };
}

export function periodMutabilityFailure(
  code: "NOT_FOUND" | "ADMISSION_PERIOD_READ_ONLY",
) {
  if (code === "ADMISSION_PERIOD_READ_ONLY") {
    return fail(
      "CONFLICT",
      "Historical admission periods are read-only. Choose an active period before making this change.",
    );
  }
  return fail("NOT_FOUND", "Application not found.");
}
