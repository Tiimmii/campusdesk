// Story 9.4: mirrors platform-access-request-list-query.ts's exact shape - no
// "server-only" guard, shared between the server-rendered initial load and
// the client-side refetch. Fixes the real bug behind "the Platform Tenants
// page doesn't show all tenants": that page never existed at all (only the
// [tenantSlug] detail route did) - RLS (tenants_select_authenticated_member)
// already grants platform_super_admin unrestricted SELECT on every tenant, so
// no RLS fix was ever needed, just this query + page.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { PlatformTenantListParams } from "@/features/tenants/platform-tenant-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type PlatformTenantSummary = {
  id: string;
  slug: string;
  displayName: string;
  status: string;
  subscriptionStatus: string;
  schoolType: string | null;
  createdAt: string;
};

export type PlatformTenantListResult = {
  tenants: PlatformTenantSummary[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type TenantRow = {
  id: string;
  slug: string;
  display_name: string;
  status: string;
  subscription_status: string;
  school_type: string | null;
  created_at: string;
};

const SUMMARY_COLUMNS = `
  id,
  slug,
  display_name,
  status,
  subscription_status,
  school_type,
  created_at
`;

function normalizeSummaryRow(row: TenantRow): PlatformTenantSummary {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    status: row.status,
    subscriptionStatus: row.subscription_status,
    schoolType: row.school_type,
    createdAt: row.created_at,
  };
}

function sanitizeSearchTerm(search: string) {
  return search
    .replace(/[%,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchPlatformTenantList(
  supabase: SupabaseClientLike,
  params: PlatformTenantListParams,
): Promise<PlatformTenantListResult> {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("tenants")
    .select(SUMMARY_COLUMNS, { count: "exact" })
    .eq("tenant_type", "school")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (search) {
    const pattern = `%${search}%`;
    query = query.or(`display_name.ilike.${pattern},slug.ilike.${pattern}`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("PLATFORM_TENANT_LIST_FAILED");
  }

  const totalCount = count ?? 0;

  return {
    tenants: ((data ?? []) as unknown as TenantRow[]).map(normalizeSummaryRow),
    totalCount,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}
