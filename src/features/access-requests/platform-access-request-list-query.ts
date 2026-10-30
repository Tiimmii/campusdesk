// Shared between the server-rendered initial load (platform-queries.ts) and the
// client-side refetch used for search/filter/pagination
// (use-platform-access-request-list.ts). No "server-only" guard - must be
// importable from a "use client" file. Platform-level query (not tenant-
// scoped) - RLS (access_requests_select_platform) restricts this to Platform
// platform actors regardless of which Supabase client issues the query.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { AccessRequestListParams } from "@/features/access-requests/platform-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type PlatformAccessRequestSummary = {
  id: string;
  schoolName: string;
  contactName: string;
  contactEmail: string;
  schoolType: string | null;
  estimatedStudentCount: number | null;
  modulesOfInterest: string[];
  status: string;
  createdAt: string;
};

export type PlatformAccessRequestListResult = {
  requests: PlatformAccessRequestSummary[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type AccessRequestRow = {
  id: string;
  school_name: string;
  contact_name: string;
  contact_email: string;
  school_type: string | null;
  estimated_student_count: number | null;
  modules_of_interest: string[] | null;
  status: string;
  created_at: string;
};

const SUMMARY_COLUMNS = `
  id,
  school_name,
  contact_name,
  contact_email,
  school_type,
  estimated_student_count,
  modules_of_interest,
  status,
  created_at
`;

export function normalizeSummaryRow(
  row: AccessRequestRow,
): PlatformAccessRequestSummary {
  return {
    id: row.id,
    schoolName: row.school_name,
    contactName: row.contact_name,
    contactEmail: row.contact_email,
    schoolType: row.school_type,
    estimatedStudentCount: row.estimated_student_count,
    modulesOfInterest: row.modules_of_interest ?? [],
    status: row.status,
    createdAt: row.created_at,
  };
}

function sanitizeSearchTerm(search: string) {
  return search
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchPlatformAccessRequestList(
  supabase: SupabaseClientLike,
  params: AccessRequestListParams,
): Promise<PlatformAccessRequestListResult> {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("access_requests")
    .select(SUMMARY_COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (search) {
    const pattern = `%${search}%`;
    query = query.or(
      `school_name.ilike.${pattern},contact_name.ilike.${pattern},contact_email.ilike.${pattern}`,
    );
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("PLATFORM_ACCESS_REQUEST_LIST_FAILED");
  }

  const totalCount = count ?? 0;

  return {
    requests: ((data ?? []) as unknown as AccessRequestRow[]).map(
      normalizeSummaryRow,
    ),
    totalCount,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}
