import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchStaffList } from "@/features/records/staff-list-query";
import type { StaffListParams } from "@/features/records/staff-filters";

export type {
  StaffRow,
  StaffListResult,
} from "@/features/records/staff-list-query";

// Server-rendered initial page load only - once mounted, the client table
// takes over search/filter/pagination via use-staff-list.ts, querying
// Supabase directly from the browser (see staff-list-query.ts for why this
// is safe: RLS scopes the result identically regardless of which Supabase
// client issued the query). This function exists so the first paint has
// data without waiting on a client round-trip, and so a no-JS/slow-hydration
// load still works.
export async function listStaff(tenantId: string, params: StaffListParams) {
  const supabase = await createServerSupabaseClient();
  return fetchStaffList(supabase, tenantId, params);
}

// role_templates is a global catalog (no tenant_id column), readable by any
// authenticated user via role_templates_select_authenticated_catalog.
export async function listAssignableRoleTemplates() {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("role_templates")
    .select("id, slug, display_name")
    .eq("template_scope", "tenant")
    .eq("is_assignable", true)
    .not("slug", "in", "(parent_guardian,student)")
    .order("display_order", { ascending: true });

  if (error) {
    throw new Error("STAFF_RECORD_ROLE_OPTIONS_FAILED");
  }

  return (data ?? []) as { id: string; slug: string; display_name: string }[];
}
