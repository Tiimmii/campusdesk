import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type Client = ReturnType<typeof createBrowserSupabaseClient>;

// Client-safe (no "server-only" import) so the fee-structure edit dialog (a
// Client Component) can fetch the affected-student count on dialog open via
// the browser Supabase client — mirroring
// src/features/admissions/period-removal-impact-query.ts's exact separation
// so this never repeats Story 9.4's client/server-bundling bug.
export async function fetchFeeStructureAffectedStudentCount(
  supabase: Client,
  tenantId: string,
  tenantSlug: string,
  feeStructureId: string,
): Promise<number> {
  const { data, error } = await supabase.rpc(
    "fee_structure_affected_student_count",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug, p_id: feeStructureId },
  );
  if (error) throw new Error("FINANCE_FEE_STRUCTURE_IMPACT_FAILED");
  return typeof data === "number" ? data : 0;
}
