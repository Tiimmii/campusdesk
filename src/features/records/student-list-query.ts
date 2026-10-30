// Shared between the server-rendered initial load (queries.ts) and the
// client-side refetch used for search/filter/pagination (use-student-list.ts).
// Deliberately has no "server-only" guard - it must be importable from a
// "use client" file. Takes an already-constructed Supabase client so the
// caller decides whether that's the server (cookie-based) or browser
// (session-storage-based) client; both carry the same user session/JWT, so
// RLS (has_tenant_permission + has_student_scope) scopes the result
// identically either way.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { StudentListParams } from "@/features/records/filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type StudentRow = {
  id: string;
  admissionNumber: string | null;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  gender: string | null;
  status: string;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  // Raw storage object path (student-photos bucket, 000170), not a
  // displayable URL - the bucket is private, so a signed URL must be
  // resolved separately (client-side, lazily, only when a photo actually
  // needs to be shown) rather than eagerly for every row in a page of
  // results.
  photoPath: string | null;
  hasAccount: boolean;
  // The underlying account's user_profiles.id (000138) - null when
  // hasAccount is false. Needed by anything targeting the actual account
  // (e.g. Story 10.3's broadcast recipient picker), not the student record.
  accountProfileId: string | null;
  accountEmail: string | null;
  // null when hasAccount is false. 'disabled' reflects the membership being
  // 'revoked' (revoke_student_account_access only touches memberships.status,
  // never the shared user_profiles.status - see 000128 - since the same
  // login can be active at another tenant); every other value mirrors
  // user_profiles.status directly.
  accountStatus: "invited" | "active" | "disabled" | "archived" | null;
};

export type StudentListResult = {
  rows: StudentRow[];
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

function paginationRange(params: StudentListParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

// Relies entirely on RLS (has_tenant_permission + has_student_scope) to bound
// which rows come back - no redundant client-side scope filter is applied
// here, since that could silently diverge from the RLS truth.
export async function fetchStudentList(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: StudentListParams,
): Promise<StudentListResult> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("students")
    .select(
      "id, admission_number, first_name, last_name, date_of_birth, gender, status, academic_level_id, department_id, photo_path, academic_levels ( name ), departments ( name )",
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

  if (params.departmentId === "unassigned") {
    query = query.is("department_id", null);
  } else if (params.departmentId !== "all") {
    query = query.eq("department_id", params.departmentId);
  }

  if (params.academicLevelId === "unassigned") {
    query = query.is("academic_level_id", null);
  } else if (params.academicLevelId !== "all") {
    query = query.eq("academic_level_id", params.academicLevelId);
  }

  if (search) {
    query = query.or(
      `first_name.ilike.%${search}%,last_name.ilike.%${search}%,admission_number.ilike.%${search}%`,
    );
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("STUDENT_RECORD_LIST_FAILED");
  }

  const rowsWithoutAccountState = (
    (data ?? []) as unknown as Array<{
      id: string;
      admission_number: string | null;
      first_name: string;
      last_name: string;
      date_of_birth: string | null;
      gender: string | null;
      status: string;
      academic_level_id: string | null;
      department_id: string | null;
      photo_path: string | null;
      academic_levels: { name: string | null } | null;
      departments: { name: string | null } | null;
    }>
  ).map((row) => ({
    id: row.id,
    admissionNumber: row.admission_number,
    firstName: row.first_name,
    lastName: row.last_name,
    dateOfBirth: row.date_of_birth,
    gender: row.gender,
    status: row.status,
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_levels?.name ?? null,
    departmentId: row.department_id,
    departmentName: row.departments?.name ?? null,
    photoPath: row.photo_path,
    hasAccount: false,
    accountProfileId: null,
    accountEmail: null,
    accountStatus: null,
  }));

  if (rowsWithoutAccountState.length === 0) {
    return {
      rows: rowsWithoutAccountState,
      totalCount: count ?? 0,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
    };
  }

  // user_profiles/memberships are embedded via student_accounts' two direct
  // FKs - safe to embed here (unlike staff_directory's own top-level-column
  // workaround) since this query never filters/sorts by the embedded
  // columns, only displays them after an already-independent
  // .in(student_id) fetch. memberships.status is needed alongside
  // user_profiles.status because revoke_student_account_access (000128)
  // only ever flips the membership - never the shared profile, which could
  // be in active use at another tenant - so "revoked" must be read from the
  // membership, not the profile.
  const { data: accountRows, error: accountError } = await supabase
    .from("student_accounts")
    .select(
      "student_id, user_profiles ( id, email, status ), memberships ( status )",
    )
    .eq("tenant_id", tenantId)
    .in(
      "student_id",
      rowsWithoutAccountState.map((row) => row.id),
    );

  if (accountError) {
    throw new Error("STUDENT_ACCOUNT_LIST_FAILED");
  }

  const accountByStudentId = new Map<
    string,
    {
      profileId: string | null;
      email: string | null;
      status: StudentRow["accountStatus"];
    }
  >(
    (
      (accountRows ?? []) as unknown as Array<{
        student_id: string;
        user_profiles: {
          id: string;
          email: string | null;
          status: StudentRow["accountStatus"];
        } | null;
        memberships: { status: string } | null;
      }>
    ).map((row) => [
      row.student_id,
      {
        profileId: row.user_profiles?.id ?? null,
        email: row.user_profiles?.email ?? null,
        status:
          row.memberships?.status === "revoked"
            ? "disabled"
            : (row.user_profiles?.status ?? null),
      },
    ]),
  );
  const rows = rowsWithoutAccountState.map((row) => {
    const account = accountByStudentId.get(row.id);
    return {
      ...row,
      hasAccount: accountByStudentId.has(row.id),
      accountProfileId: account?.profileId ?? null,
      accountEmail: account?.email ?? null,
      accountStatus: account?.status ?? null,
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
