import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchProspectList } from "@/features/records/prospect-list-query";
import type { ProspectListParams } from "@/features/records/prospect-filters";

export type {
  ProspectLinkedGuardian,
  ProspectRow,
  ProspectListResult,
} from "@/features/records/prospect-list-query";

// Server-rendered initial page load only - once mounted, the client table
// takes over search/filter/pagination via use-prospect-list.ts, querying
// Supabase directly from the browser (see prospect-list-query.ts).
export async function listProspects(
  tenantId: string,
  params: ProspectListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchProspectList(supabase, tenantId, params);
}

export async function listActiveGuardianOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("guardians")
    .select("id, first_name, last_name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("last_name", { ascending: true })
    .order("first_name", { ascending: true });

  if (error) {
    throw new Error("PROSPECT_RECORD_GUARDIAN_OPTIONS_FAILED");
  }

  return (data ?? []) as {
    id: string;
    first_name: string;
    last_name: string;
  }[];
}
