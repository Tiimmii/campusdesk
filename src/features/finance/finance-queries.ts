import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  fetchFeeCategories,
  fetchFeeStructures,
  fetchPaymentCategories,
  type FeeStructureRow,
  type FinanceCategoryRow,
} from "@/features/finance/finance-list-query";
import {
  fetchStudentFeeBalances,
  type BalanceListResult,
} from "@/features/finance/balance-list-query";
import type { BalanceListParams } from "@/features/finance/balance-filters";

export type { FeeStructureRow, FinanceCategoryRow };

export type PaymentReceiptDetail = {
  id: string;
  amount: number;
  paymentDate: string;
  reference: string | null;
  note: string | null;
  receiptNumber: number;
  studentFirstName: string;
  studentLastName: string;
  studentAdmissionNumber: string | null;
  paymentCategoryName: string;
};

type PaymentReceiptRawRow = {
  id: string;
  amount: number;
  payment_date: string;
  reference: string | null;
  note: string | null;
  receipt_number: number;
  student_first_name: string;
  student_last_name: string;
  student_admission_number: string | null;
  payment_category_name: string;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FinanceBalanceStatusSummary = {
  balanceStatus: "paid" | "partial" | "unpaid" | "no_fees";
  studentCount: number;
  totalAmountDue: number;
  totalAmountPaid: number;
  totalBalanceDue: number;
};

export type FinanceCategorySummary = {
  paymentCategoryId: string;
  paymentCategoryName: string;
  totalAmount: number;
  paymentCount: number;
};

export type FinanceAcademicLevelSummary = {
  academicLevelId: string | null;
  academicLevelName: string | null;
  studentCount: number;
  totalAmountDue: number;
  totalAmountPaid: number;
};

export type FinanceDashboardSummary = {
  balanceSummary: FinanceBalanceStatusSummary[];
  categorySummary: FinanceCategorySummary[];
  academicLevelSummary: FinanceAcademicLevelSummary[];
};

export type FinanceAcademicOptions = {
  sessions: { id: string; name: string }[];
  terms: { id: string; name: string; sessionId: string }[];
  levels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
};

export async function listFeeCategories(
  tenantId: string,
): Promise<FinanceCategoryRow[]> {
  const supabase = await createServerSupabaseClient();
  return fetchFeeCategories(supabase, tenantId);
}

export async function listPaymentCategories(
  tenantId: string,
): Promise<FinanceCategoryRow[]> {
  const supabase = await createServerSupabaseClient();
  return fetchPaymentCategories(supabase, tenantId);
}

export async function listFeeStructures(
  tenantId: string,
): Promise<FeeStructureRow[]> {
  const supabase = await createServerSupabaseClient();
  return fetchFeeStructures(supabase, tenantId);
}

export async function listStudentFeeBalances(
  tenantId: string,
  tenantSlug: string,
  params: BalanceListParams,
): Promise<BalanceListResult> {
  const supabase = await createServerSupabaseClient();
  return fetchStudentFeeBalances(supabase, tenantId, tenantSlug, params);
}

// Scoped to original payments only (corrects_payment_id is null) - a
// correction row isn't receipt-shaped and has no view for this story
// (Resolved Decision 14). "Not found," "belongs to a different tenant,"
// and "is a correction" all return null identically, so the receipt page
// can render the same access-unavailable state for all three.
//
// Code-review fix: this used to read `students` via a direct PostgREST
// embedded select, which is subject to `students_select_permitted` RLS -
// that policy requires `records.student.read`, which Accountants don't
// hold, so the embed silently came back null for a legitimate Accountant
// viewing a real payment. Now calls get_payment_receipt_detail (security
// definer, gated on resolve_finance_actor), matching
// list_student_fee_balances's established pattern for reading `students`
// without requiring Records permissions.
export async function getPaymentReceiptDetail(
  tenantId: string,
  tenantSlug: string,
  paymentId: string,
): Promise<PaymentReceiptDetail | null> {
  if (!UUID_PATTERN.test(paymentId)) return null;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("get_payment_receipt_detail", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
    p_payment_id: paymentId,
  });
  if (error) throw new Error("FINANCE_PAYMENT_RECEIPT_DETAIL_FAILED");

  const rows = (data ?? []) as unknown as PaymentReceiptRawRow[];
  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    amount: row.amount,
    paymentDate: row.payment_date,
    reference: row.reference,
    note: row.note,
    receiptNumber: row.receipt_number,
    studentFirstName: row.student_first_name,
    studentLastName: row.student_last_name,
    studentAdmissionNumber: row.student_admission_number,
    paymentCategoryName: row.payment_category_name,
  };
}

// One call = one audit_events row (get_finance_dashboard_summary writes it
// server-side, once, after computing all three summaries) - AC3 requires
// financial report access itself be audited, unlike every other Finance
// read path in this codebase. Do not add a second call site for this RPC
// that could double the audit count for a single dashboard view.
export async function getFinanceDashboardSummary(
  tenantId: string,
  tenantSlug: string,
): Promise<FinanceDashboardSummary> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("get_finance_dashboard_summary", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
  });
  if (error) throw new Error("FINANCE_DASHBOARD_SUMMARY_FAILED");

  return (data ?? {
    balanceSummary: [],
    categorySummary: [],
    academicLevelSummary: [],
  }) as unknown as FinanceDashboardSummary;
}

export type PaymentSubaccountRow = {
  id: string;
  businessName: string;
  settlementBankCode: string;
  settlementBankName: string;
  accountNumber: string;
  accountName: string | null;
  verificationStatus: "pending" | "verified" | "failed";
  verificationError: string | null;
  updatedAt: string;
};

// Staff-facing full row (RLS's payment_subaccounts_select_staff policy is
// the real boundary here - this is a plain table read, safe because only
// finance.subaccount.manage holders can ever see a row through it).
export async function getPaymentSubaccount(
  tenantId: string,
): Promise<PaymentSubaccountRow | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("payment_subaccounts")
    .select(
      "id, business_name, settlement_bank_code, settlement_bank_name, account_number, account_name, verification_status, verification_error, updated_at",
    )
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw new Error("PAYMENT_SUBACCOUNT_FETCH_FAILED");
  if (!data) return null;

  return {
    id: data.id,
    businessName: data.business_name,
    settlementBankCode: data.settlement_bank_code,
    settlementBankName: data.settlement_bank_name,
    accountNumber: data.account_number,
    accountName: data.account_name,
    verificationStatus: data.verification_status,
    verificationError: data.verification_error,
    updatedAt: data.updated_at,
  };
}

// Payer-facing narrow read (Subtask 3.3) - Story 11.3's "Pay online" gate
// consumes this, not the staff-facing row above. Calls
// get_payment_subaccount_status rather than selecting the table directly:
// a Parent/Student holds no finance.subaccount.manage permission, so RLS
// would show them nothing anyway, and this RPC is the one narrow channel
// designed to answer "is this tenant's subaccount verified" without ever
// exposing bank account details (see 000144's own header comment).
export async function fetchPaymentSubaccountStatus(
  tenantId: string,
  tenantSlug: string,
): Promise<"pending" | "verified" | "failed"> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("get_payment_subaccount_status", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
  });
  if (error) throw new Error("PAYMENT_SUBACCOUNT_STATUS_FETCH_FAILED");

  const row = Array.isArray(data) ? data[0] : data;
  // No subaccount created yet reads the same as 'pending' - payment can't
  // be available either way (AC3).
  return row?.verification_status ?? "pending";
}

export async function listFinanceAcademicOptions(
  tenantId: string,
): Promise<FinanceAcademicOptions> {
  const supabase = await createServerSupabaseClient();
  const [sessions, terms, levels, departments] = await Promise.all([
    supabase
      .from("academic_sessions")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("start_date", { ascending: false, nullsFirst: false }),
    supabase
      .from("academic_terms")
      .select("id,name,session_id")
      .eq("tenant_id", tenantId)
      .order("sequence"),
    supabase
      .from("academic_levels")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("sequence"),
    supabase
      .from("departments")
      .select("id,name")
      .eq("tenant_id", tenantId)
      .order("name"),
  ]);
  if (sessions.error || terms.error || levels.error || departments.error) {
    throw new Error("FINANCE_ACADEMIC_OPTIONS_LIST_FAILED");
  }
  return {
    sessions: (sessions.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
    })),
    terms: (terms.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      sessionId: row.session_id,
    })),
    levels: (levels.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    departments: (departments.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
    })),
  };
}
