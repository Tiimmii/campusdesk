// Shared between the server-rendered initial load (guardian-queries.ts) and
// the client-side refetch used for search/filter/pagination
// (use-guardian-list.ts). No "server-only" guard - must be importable from a
// "use client" file.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { GuardianListParams } from "@/features/records/guardian-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type GuardianLinkedStudent = {
  linkId: string;
  studentId: string;
  studentName: string;
  relationshipLabel: string;
  isPrimaryContact: boolean;
};

export type GuardianRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  status: string;
  links: GuardianLinkedStudent[];
  hasAccount: boolean;
  // null when hasAccount is false. 'disabled' reflects the membership
  // being 'revoked' (revoke_guardian_account_access only touches
  // memberships.status, never the shared user_profiles.status - see
  // 000128 - since the same login can be active at another tenant); every
  // other value mirrors user_profiles.status directly.
  accountStatus: "invited" | "active" | "disabled" | "archived" | null;
  // Self-service (user_profiles.avatar_url, 000097) - null when hasAccount
  // is false, same as accountStatus. Display-only, no admin override - a
  // guardian always has a real login, so this is the same self-service
  // avatar every other account type in this app already has.
  avatarPath: string | null;
};

export type GuardianListResult = {
  rows: GuardianRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export function sanitizeSearchTerm(search: string) {
  return search
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function paginationRange(params: GuardianListParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

type GuardianRawRow = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  status: string;
  student_guardians: Array<{
    id: string;
    relationship_label: string;
    is_primary_contact: boolean;
    students: { id: string; first_name: string; last_name: string } | null;
  }> | null;
};

function mapGuardianRow(row: GuardianRawRow): GuardianRow {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    status: row.status,
    links: (row.student_guardians ?? [])
      .filter((link) => link.students !== null)
      .map((link) => ({
        linkId: link.id,
        studentId: link.students!.id,
        studentName: `${link.students!.first_name} ${link.students!.last_name}`,
        relationshipLabel: link.relationship_label,
        isPrimaryContact: link.is_primary_contact,
      })),
    hasAccount: false,
    accountStatus: null,
    avatarPath: null,
  };
}

// Relies entirely on RLS (has_tenant_permission + has_guardian_scope /
// has_student_scope on the joined link table) to bound which rows come back
// - no redundant client-side scope filter is applied here.
export async function fetchGuardianList(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: GuardianListParams,
): Promise<GuardianListResult> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("guardians")
    .select(
      "id, first_name, last_name, email, phone, status, student_guardians ( id, relationship_label, is_primary_contact, students ( id, first_name, last_name ) )",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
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

  if (search) {
    query = query.or(
      `first_name.ilike.%${search}%,last_name.ilike.%${search}%,email.ilike.%${search}%`,
    );
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("GUARDIAN_RECORD_LIST_FAILED");
  }

  const rowsWithoutAccountState = (
    (data ?? []) as unknown as GuardianRawRow[]
  ).map(mapGuardianRow);

  if (rowsWithoutAccountState.length === 0) {
    return {
      rows: rowsWithoutAccountState,
      totalCount: count ?? 0,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
    };
  }

  // user_profiles/memberships are embedded via guardian_accounts' two
  // direct FKs, mirroring fetchStudentList's own identical shape.
  // memberships.status is needed alongside user_profiles.status because
  // revoke_guardian_account_access (000128) only ever flips the membership
  // - never the shared profile, which could be in active use at another
  // tenant - so "revoked" must be read from the membership, not the
  // profile.
  const { data: accountRows, error: accountError } = await supabase
    .from("guardian_accounts")
    .select(
      "guardian_id, user_profiles ( status, avatar_url ), memberships ( status )",
    )
    .eq("tenant_id", tenantId)
    .in(
      "guardian_id",
      rowsWithoutAccountState.map((row) => row.id),
    );

  if (accountError) {
    throw new Error("GUARDIAN_ACCOUNT_LIST_FAILED");
  }

  const accountByGuardianId = new Map<
    string,
    { status: GuardianRow["accountStatus"]; avatarPath: string | null }
  >(
    (
      (accountRows ?? []) as unknown as Array<{
        guardian_id: string;
        user_profiles: {
          status: GuardianRow["accountStatus"];
          avatar_url: string | null;
        } | null;
        memberships: { status: string } | null;
      }>
    ).map((row) => [
      row.guardian_id,
      {
        status:
          row.memberships?.status === "revoked"
            ? "disabled"
            : (row.user_profiles?.status ?? null),
        avatarPath: row.user_profiles?.avatar_url ?? null,
      },
    ]),
  );
  const rows = rowsWithoutAccountState.map((row) => {
    const account = accountByGuardianId.get(row.id);
    return {
      ...row,
      hasAccount: accountByGuardianId.has(row.id),
      accountStatus: account?.status ?? null,
      avatarPath: account?.avatarPath ?? null,
    };
  });

  return {
    rows,
    totalCount: count ?? 0,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
  };
}
