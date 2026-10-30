// Shared between the server-rendered initial load (staff-queries.ts) and the
// client-side refetch used for search/filter/pagination (use-staff-list.ts).
// Deliberately has no "server-only" guard - it must be importable from a
// "use client" file. Takes an already-constructed Supabase client so the
// caller decides whether that's the server (cookie-based) or browser
// (session-storage-based) client; both carry the same user session/JWT, so
// RLS scopes the result identically either way - there is no separate
// authorization check performed here beyond what RLS enforces (the
// staff_directory view is security_invoker, so it enforces the exact same
// RLS as querying memberships/user_profiles directly - see 000033).
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { StaffListParams } from "@/features/records/staff-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type StaffRow = {
  membershipId: string;
  // The underlying account's user_profiles.id (000138) - distinct from
  // membershipId above. Needed by anything targeting the actual account
  // (e.g. Story 10.3's broadcast recipient picker), not the membership
  // record itself.
  userProfileId: string;
  displayName: string;
  email: string;
  // Storage PATH in user-avatars (000097), not a usable <img src> directly
  // - self-service only (set by the staff member via Account Settings, an
  // admin cannot upload one here), resolved to a signed URL client-side
  // via useSignedPhotoUrls (000175 adds the storage policy that lets an
  // admin with records.staff.read sign a colleague's own avatar object).
  avatarPath: string | null;
  roleTemplateId: string;
  roleTemplateSlug: string;
  roleTemplateLabel: string;
  scope: Record<string, unknown>;
  invitationStatus: string;
  staffId: string | null;
  jobTitle: string | null;
  departmentId: string | null;
  departmentName: string | null;
  employmentStatus: string | null;
  hireDate: string | null;
  // 'revoked' is set by revoke_staff_account_access - other values mirror
  // memberships.status directly.
  membershipStatus: string;
  // 'disabled' is set by revoke_staff_account_access - other values
  // mirror user_profiles.status directly.
  profileStatus: string;
};

export type StaffListResult = {
  rows: StaffRow[];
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

function paginationRange(params: StaffListParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

type StaffRawRow = {
  id: string;
  user_profile_id: string;
  role_template_id: string;
  scope: Record<string, unknown> | null;
  invitation_status: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  membership_status: string;
  profile_status: string;
  role_templates: {
    slug: string;
    display_name: string;
    template_scope: string;
  } | null;
  staff: Array<{
    id: string;
    job_title: string | null;
    department_id: string | null;
    employment_status: string;
    hire_date: string | null;
    departments: { name: string } | null;
  }> | null;
};

function mapStaffRow(row: StaffRawRow): StaffRow {
  const staffRecord = (row.staff ?? [])[0] ?? null;

  return {
    membershipId: row.id,
    userProfileId: row.user_profile_id,
    displayName: row.display_name ?? "Unknown",
    email: row.email ?? "",
    avatarPath: row.avatar_url ?? null,
    roleTemplateId: row.role_template_id,
    roleTemplateSlug: row.role_templates?.slug ?? "",
    roleTemplateLabel: row.role_templates?.display_name ?? "Unknown role",
    scope: row.scope ?? {},
    invitationStatus: row.invitation_status,
    staffId: staffRecord?.id ?? null,
    jobTitle: staffRecord?.job_title ?? null,
    departmentId: staffRecord?.department_id ?? null,
    departmentName: staffRecord?.departments?.name ?? null,
    employmentStatus: staffRecord?.employment_status ?? null,
    hireDate: staffRecord?.hire_date ?? null,
    membershipStatus: row.membership_status,
    profileStatus: row.profile_status,
  };
}

// Membership-centric: shows every staff-eligible membership (excludes
// parent_guardian/student role templates), whether or not it has an
// attached staff employment record yet - an admin can attach one via
// create_staff_record.
export async function fetchStaffList(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: StaffListParams,
): Promise<StaffListResult> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  // Queries the staff_directory view (000033), not memberships directly -
  // display_name/email are genuine top-level columns there (flattened from
  // user_profiles), not a PostgREST embed. This matters for two reasons:
  // filtering/ordering a top-level query by an EMBEDDED resource's column
  // only affects rows/order WITHIN that embed, never the parent row set -
  // that previously caused every membership row to show up regardless of
  // search/status, with "Unknown" for any row whose embed didn't match (see
  // the s7 support doc, Theme 14). And there is no embed-based workaround
  // for ORDERING by a joined column at all (verified against a live
  // PostgREST instance - it silently has no effect), which alphabetical
  // sort needs.
  //
  // `staff` is still a genuine embed (one-to-many, from the view's own `id`
  // matching staff.membership_id) and still needs `!inner` to correctly
  // filter the parent row set by status/department - but only when one of
  // those filters is actually active, since this view's whole point (see
  // mapStaffRow above) is to also show memberships with NO staff record
  // when nothing is filtered, and forcing !inner unconditionally would
  // silently drop those rows.
  const staffRequiresInnerJoin =
    params.status !== "all" || params.departmentId !== "all";
  const staffEmbed = staffRequiresInnerJoin ? "staff!inner" : "staff";

  let query = supabase
    .from("staff_directory")
    .select(
      `id, user_profile_id, role_template_id, scope, invitation_status, display_name, email, avatar_url, membership_status, profile_status, role_templates!inner ( slug, display_name, template_scope ), ${staffEmbed} ( id, job_title, department_id, employment_status, hire_date, departments ( name ) )`,
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    .is("deleted_at", null)
    .not("role_templates.slug", "in", "(parent_guardian,student)")
    .eq("role_templates.template_scope", "tenant")
    .range(from, to);

  if (params.sort === "alphabetical") {
    query = query.order("display_name", {
      ascending: true,
      nullsFirst: false,
    });
  } else {
    query = query.order("created_at", { ascending: false });
  }

  if (params.status !== "all") {
    query = query.eq("staff.employment_status", params.status);
  }

  if (params.departmentId === "unassigned") {
    query = query.is("staff.department_id", null);
  } else if (params.departmentId !== "all") {
    query = query.eq("staff.department_id", params.departmentId);
  }

  if (search) {
    query = query.or(`display_name.ilike.%${search}%,email.ilike.%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("STAFF_RECORD_LIST_FAILED");
  }

  const rows = ((data ?? []) as unknown as StaffRawRow[]).map(mapStaffRow);

  return {
    rows,
    totalCount: count ?? 0,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / params.pageSize)),
  };
}
