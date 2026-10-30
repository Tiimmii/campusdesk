import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type Client = ReturnType<typeof createBrowserSupabaseClient>;

export type AdmissionPeriodRemovalImpact = {
  prospectCount: number;
  answerCount: number;
  requirementCount: number;
  assessmentCount: number;
  conversionCount: number;
};

export function admissionPeriodRemovalImpactTotal(
  impact: AdmissionPeriodRemovalImpact,
) {
  return (
    impact.prospectCount +
    impact.answerCount +
    impact.requirementCount +
    impact.assessmentCount +
    impact.conversionCount
  );
}

type RemovalImpactRpcRow = {
  prospect_count: number | null;
  answer_count: number | null;
  requirement_count: number | null;
  assessment_count: number | null;
  conversion_count: number | null;
};

// Client-safe (no "server-only" import) so the destructive-removal dialog
// (a Client Component) can fetch a fresh impact preview at dialog-open time
// via the browser Supabase client, matching this codebase's established
// admin-dialog fetching convention. Backed by the `admission_period_removal_impact`
// SQL function, which `delete_admission_period` also calls internally so the
// number shown here always matches what gates and gets audited at deletion time.
export async function fetchAdmissionPeriodRemovalImpact(
  supabase: Client,
  tenantId: string,
  tenantSlug: string,
  periodId: string,
): Promise<AdmissionPeriodRemovalImpact> {
  const { data, error } = await supabase.rpc(
    "admission_period_removal_impact",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug, p_id: periodId },
  );
  if (error) throw new Error("ADMISSION_PERIOD_REMOVAL_IMPACT_FAILED");
  const row = (Array.isArray(data) ? data[0] : data) as
    | RemovalImpactRpcRow
    | undefined;
  return {
    prospectCount: row?.prospect_count ?? 0,
    answerCount: row?.answer_count ?? 0,
    requirementCount: row?.requirement_count ?? 0,
    assessmentCount: row?.assessment_count ?? 0,
    conversionCount: row?.conversion_count ?? 0,
  };
}
