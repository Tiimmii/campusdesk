// Shared between the server-rendered initial load (prospect-queries.ts) and
// the client-side refetch used for search/filter/pagination
// (use-prospect-list.ts). No "server-only" guard - must be importable from a
// "use client" file.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { ProspectListParams } from "@/features/records/prospect-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

const PUBLIC_ADMISSIONS_ROUTE = "/api/public-admissions";
const RECORDS_PROSPECT_VISIBILITY_FILTER = [
  "source_metadata->>route.is.null",
  `source_metadata->>route.neq.${PUBLIC_ADMISSIONS_ROUTE}`,
  "eligibility_status.eq.eligible",
].join(",");

export type ProspectLinkedGuardian = {
  linkId: string;
  guardianId: string;
  guardianName: string;
  relationshipLabel: string;
  isPrimaryContact: boolean;
};

export type ProspectRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  status: string;
  eligibilityStatus: string;
  updatedAt: string;
  guardians: ProspectLinkedGuardian[];
  // Admin-settable (mirrors students.photo_path, 000176) - prospects have
  // no login account, so this can't be self-service the way Staff/
  // Guardian avatars are.
  photoPath: string | null;
};

export type ProspectListResult = {
  rows: ProspectRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function sanitizeSearchTerm(search: string) {
  return search
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function paginationRange(params: ProspectListParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

type ProspectRawRow = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  date_of_birth: string | null;
  status: string;
  eligibility_status: string;
  updated_at: string;
  photo_path: string | null;
  prospect_guardians: Array<{
    id: string;
    relationship_label: string;
    is_primary_contact: boolean;
    guardians: { id: string; first_name: string; last_name: string } | null;
  }> | null;
};

function mapProspectRow(row: ProspectRawRow): ProspectRow {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    dateOfBirth: row.date_of_birth,
    status: row.status,
    eligibilityStatus: row.eligibility_status,
    updatedAt: row.updated_at,
    photoPath: row.photo_path,
    guardians: (row.prospect_guardians ?? [])
      .filter((link) => link.guardians !== null)
      .map((link) => ({
        linkId: link.id,
        guardianId: link.guardians!.id,
        guardianName: `${link.guardians!.first_name} ${link.guardians!.last_name}`,
        relationshipLabel: link.relationship_label,
        isPrimaryContact: link.is_primary_contact,
      })),
  };
}

// Live feedback (2026-08-26): "i cant still see prospect that just applied
// to the school on email broadcast ... add a new category like applicants".
// The exact inverse of RECORDS_PROSPECT_VISIBILITY_FILTER above - a fresh
// public-admissions applicant, still eligibility_status='pending' (the
// column's actual default, per 000021_prospect_records_foundation.sql).
// Deliberately status='pending' rather than "not eligible" (which would
// also catch 'ineligible' rows already reviewed and rejected on
// eligibility grounds) - "applicants" means "just applied, not yet
// reviewed", not "every prospect who isn't formally eligible yet".
// Records>Prospects intentionally never surfaces this set (see that
// filter's own comment); this is a broadcast-only audience.
export async function fetchApplicantProspectList(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: ProspectListParams,
  options?: { excludeStatuses?: string[] },
): Promise<ProspectListResult> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("prospects")
    .select(
      "id, first_name, last_name, email, phone, date_of_birth, status, eligibility_status, updated_at, photo_path, prospect_guardians ( id, relationship_label, is_primary_contact, guardians ( id, first_name, last_name ) )",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    .eq("source_metadata->>route", PUBLIC_ADMISSIONS_ROUTE)
    .eq("eligibility_status", "pending")
    .range(from, to);

  if (params.sort === "alphabetical") {
    query = query
      .order("last_name", { ascending: true })
      .order("first_name", { ascending: true });
  } else {
    query = query.order("created_at", { ascending: false });
  }

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (options?.excludeStatuses && options.excludeStatuses.length > 0) {
    query = query.not("status", "in", `(${options.excludeStatuses.join(",")})`);
  }

  if (search) {
    query = query.or(
      `first_name.ilike.%${search}%,last_name.ilike.%${search}%,email.ilike.%${search}%`,
    );
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("PROSPECT_RECORD_LIST_FAILED");
  }

  const rows = ((data ?? []) as unknown as ProspectRawRow[]).map(
    mapProspectRow,
  );

  return {
    rows,
    totalCount: count ?? 0,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
  };
}

// Relies entirely on RLS (has_active_tenant_module + has_tenant_permission)
// to bound which rows come back - no redundant client-side scope filter is
// applied here (prospects have no scope dimension).
export async function fetchProspectList(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: ProspectListParams,
  // Optional statuses to exclude server-side, applied in addition to
  // params.status. Needed by callers (the broadcast recipient picker) that
  // want to exclude several statuses at once - params.status is a single
  // exact-match filter, not a multi-exclude, and filtering the excluded
  // statuses out client-side after pagination would make totalCount/
  // totalPages wrong and pages render short or empty.
  options?: { excludeStatuses?: string[] },
): Promise<ProspectListResult> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("prospects")
    .select(
      "id, first_name, last_name, email, phone, date_of_birth, status, eligibility_status, updated_at, photo_path, prospect_guardians ( id, relationship_label, is_primary_contact, guardians ( id, first_name, last_name ) )",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    // Records > Prospects should stay a curated prospect workspace, not a
    // duplicate raw admissions queue. Public-admissions applicants remain in
    // Admissions until they pass the current qualification threshold.
    .or(RECORDS_PROSPECT_VISIBILITY_FILTER)
    .range(from, to);

  if (params.sort === "alphabetical") {
    query = query
      .order("last_name", { ascending: true })
      .order("first_name", { ascending: true });
  } else {
    query = query.order("created_at", { ascending: false });
  }

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (options?.excludeStatuses && options.excludeStatuses.length > 0) {
    query = query.not("status", "in", `(${options.excludeStatuses.join(",")})`);
  }

  if (search) {
    query = query.or(
      `first_name.ilike.%${search}%,last_name.ilike.%${search}%,email.ilike.%${search}%`,
    );
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("PROSPECT_RECORD_LIST_FAILED");
  }

  const rows = ((data ?? []) as unknown as ProspectRawRow[]).map(
    mapProspectRow,
  );

  return {
    rows,
    totalCount: count ?? 0,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
  };
}
