// Shared between the server-rendered initial load (balance-queries.ts) and
// the client-side refetch used for search/filter/pagination
// (use-balance-list.ts). Deliberately has no "server-only" guard - it must
// be importable from a "use client" file. Calls the list_student_fee_balances
// RPC (security definer) rather than querying a table/view directly, since
// this report reads `students` without requiring the caller to hold Records
// permissions - see the story's Resolved Decision 3.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { BalanceListParams } from "@/features/finance/balance-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type BalanceStatus = "paid" | "partial" | "unpaid" | "no_fees";

export type StudentBalanceRow = {
  studentId: string;
  admissionNumber: string | null;
  firstName: string;
  lastName: string;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: string;
  amountDue: number;
  amountPaid: number;
  balanceDue: number;
  balanceStatus: BalanceStatus;
};

export type BalanceListResult = {
  rows: StudentBalanceRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type BalanceRawRow = {
  student_id: string;
  admission_number: string | null;
  first_name: string;
  last_name: string;
  academic_level_id: string | null;
  academic_level_name: string | null;
  department_id: string | null;
  department_name: string | null;
  status: string;
  amount_due: number;
  amount_paid: number;
  balance_due: number;
  balance_status: BalanceStatus;
  total_count: number;
};

function mapBalanceRow(row: BalanceRawRow): StudentBalanceRow {
  return {
    studentId: row.student_id,
    admissionNumber: row.admission_number,
    firstName: row.first_name,
    lastName: row.last_name,
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_level_name,
    departmentId: row.department_id,
    departmentName: row.department_name,
    status: row.status,
    amountDue: row.amount_due,
    amountPaid: row.amount_paid,
    balanceDue: row.balance_due,
    balanceStatus: row.balance_status,
  };
}

export async function fetchStudentFeeBalances(
  supabase: SupabaseClientLike,
  tenantId: string,
  tenantSlug: string,
  params: BalanceListParams,
): Promise<BalanceListResult> {
  const { data, error } = await supabase.rpc("list_student_fee_balances", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
    p_search: params.search || null,
    p_status: params.status,
    p_academic_level_id:
      params.academicLevelId === "all" ? null : params.academicLevelId,
    p_department_id: params.departmentId === "all" ? null : params.departmentId,
    p_balance_status: params.balanceStatus,
    p_page: params.page,
    p_page_size: params.pageSize,
  });
  if (error) throw new Error("FINANCE_STUDENT_BALANCES_LIST_FAILED");

  const rawRows = (data ?? []) as unknown as BalanceRawRow[];

  // total_count rides on each returned row (count(*) over()), so a page
  // requested past the end of the result set (e.g. stale `page` state after
  // a concurrent edit shrinks the total, reached via the Refresh button)
  // comes back with zero rows and no row to carry the true total. Rather
  // than trusting a false totalCount=0/totalPages=1, self-correct back to
  // page 1 - unlike this codebase's other paginated lists (which use
  // PostgREST's {count: "exact"} + .range(), where the count is independent
  // of whether any rows come back), this RPC-based pattern doesn't have
  // that guarantee for free.
  if (rawRows.length === 0 && params.page > 1) {
    return fetchStudentFeeBalances(supabase, tenantId, tenantSlug, {
      ...params,
      page: 1,
    });
  }

  const totalCount = rawRows[0]?.total_count ?? 0;

  return {
    rows: rawRows.map(mapBalanceRow),
    totalCount,
    page: rawRows.length === 0 ? 1 : params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}
