// Shared between the client-side Payment History dialog
// (payment-history-dialog.tsx) fetch and any future server-rendered use.
// Deliberately has no "server-only" guard - it must be importable from a
// "use client" file, matching balance-list-query.ts's/finance-list-query.ts's
// precedent. A direct .from("payments").select() (not an RPC) - this is a
// filtered, unaggregated read on a single tenant/student pair, and RLS
// (payments_select_permitted, gated on finance.payments.read) already
// authorizes it; no security-definer aggregation logic is needed the way
// list_student_fee_balances needs one.
//
// The payment_categories join uses the explicit `!payments_tenant_category_fk`
// constraint-name hint - fetchFeeStructures (finance-list-query.ts) already
// establishes that PostgREST embedding works fine for this codebase's
// composite tenant-scoped FKs as long as the constraint name is given
// explicitly to disambiguate.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type PaymentHistoryRow = {
  id: string;
  amount: number;
  paymentCategoryId: string | null;
  paymentCategoryName: string;
  paymentDate: string;
  reference: string | null;
  note: string | null;
  receiptNumber: number;
  correctsPaymentId: string | null;
  createdAt: string;
};

type PaymentHistoryRawRow = {
  id: string;
  amount: number;
  payment_category_id: string | null;
  source: "manual" | "online";
  payment_date: string;
  reference: string | null;
  note: string | null;
  receipt_number: number;
  corrects_payment_id: string | null;
  created_at: string;
  payment_categories: { name: string } | null;
};

export async function fetchStudentPayments(
  supabase: SupabaseClientLike,
  tenantId: string,
  studentId: string,
): Promise<PaymentHistoryRow[]> {
  const { data, error } = await supabase
    .from("payments")
    .select(
      "id, amount, payment_category_id, source, payment_date, reference, note, receipt_number, corrects_payment_id, created_at, payment_categories!payments_tenant_category_fk(name)",
    )
    .eq("tenant_id", tenantId)
    .eq("student_id", studentId)
    .order("receipt_number");
  if (error) throw new Error("FINANCE_STUDENT_PAYMENTS_LIST_FAILED");

  return ((data ?? []) as unknown as PaymentHistoryRawRow[]).map((row) => ({
    id: row.id,
    amount: row.amount,
    paymentCategoryId: row.payment_category_id,
    // An online payment (Story 11.3) has no payment_category_id at all - the
    // three RPCs (receipt/dashboard/export) already special-case this to
    // "Online Payments" (review fix, 2026-09-03); this client-fetched list
    // predates that fix and needs the same fallback, or it shows the
    // generic "Unknown category" for every online payment.
    paymentCategoryName:
      row.payment_categories?.name ??
      (row.source === "online" ? "Online Payments" : "Unknown category"),
    paymentDate: row.payment_date,
    reference: row.reference,
    note: row.note,
    receiptNumber: row.receipt_number,
    correctsPaymentId: row.corrects_payment_id,
    createdAt: row.created_at,
  }));
}
