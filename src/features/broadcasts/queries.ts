import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

// Standalone balance-only read for the compose wizard - fetchBroadcastCreditLedger
// (src/features/broadcast-credits/queries.ts) also returns the balance, but
// requires a full paginated ledger-history fetch alongside it, which this
// page has no use for.
export async function fetchCurrentBroadcastCreditBalance(
  tenantId: string,
): Promise<number> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "broadcast_credit_ledger_balance",
    {
      p_tenant_id: tenantId,
    },
  );

  if (error || data === null) {
    throw new Error("BROADCAST_CREDIT_BALANCE_LOAD_FAILED");
  }

  return Number(data);
}

export type AudienceFilterOption = { id: string; name: string };

export type AudienceFilterOptions = {
  departments: AudienceFilterOption[];
  academicLevels: AudienceFilterOption[];
};

// Server-rendered once (department/level lists are small, static-ish
// reference data - no need for the client-fetch treatment the recipient
// candidate lists themselves get). Mirrors finance-queries.ts's own
// listFinanceAcademicOptions shape, narrowed to just the two filters the
// compose wizard's Staff/Student pickers need.
export async function listAudienceFilterOptions(
  tenantId: string,
): Promise<AudienceFilterOptions> {
  const supabase = await createServerSupabaseClient();
  const [departments, academicLevels] = await Promise.all([
    supabase
      .from("departments")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("name"),
    supabase
      .from("academic_levels")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("sequence"),
  ]);

  if (departments.error || academicLevels.error) {
    throw new Error("BROADCAST_AUDIENCE_FILTER_OPTIONS_LIST_FAILED");
  }

  return {
    departments: departments.data ?? [],
    academicLevels: academicLevels.data ?? [],
  };
}
