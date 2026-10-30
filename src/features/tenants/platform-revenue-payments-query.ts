// Client-side data source for the per-school payment-level revenue
// breakdown (live feedback, 2026-09-04) - deliberately has no "server-only"
// guard, mirroring audit-log-query.ts's own identical split: this must be
// importable from the "use client" dialog that calls it on open, via the
// browser Supabase client. list_platform_revenue_payments is security
// definer and re-checks has_platform_role('platform_super_admin') itself, so
// calling it from a browser client is safe - same posture list_audit_events
// already established for this exact "Platform-only RPC called client-side"
// shape.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type PlatformRevenuePaymentRow = {
  receiptNumber: number;
  paymentDate: string;
  studentFirstName: string;
  studentLastName: string;
  grossAmount: number;
  netAmount: number;
  netCommissionAmount: number;
  netServiceFeeAmount: number;
};

type RawRow = {
  receipt_number: number;
  payment_date: string;
  student_first_name: string;
  student_last_name: string;
  gross_amount: number;
  net_amount: number;
  net_commission_amount: number;
  net_service_fee_amount: number;
};

export async function fetchPlatformRevenuePayments(
  supabase: SupabaseClientLike,
  tenantId: string,
  dateFrom: string | null,
  dateTo: string | null,
): Promise<PlatformRevenuePaymentRow[]> {
  const { data, error } = await supabase.rpc("list_platform_revenue_payments", {
    p_tenant_id: tenantId,
    p_date_from: dateFrom,
    p_date_to: dateTo,
  });
  if (error) throw new Error("PLATFORM_REVENUE_PAYMENTS_LIST_FAILED");

  return ((data ?? []) as RawRow[]).map((row) => ({
    receiptNumber: row.receipt_number,
    paymentDate: row.payment_date,
    studentFirstName: row.student_first_name,
    studentLastName: row.student_last_name,
    grossAmount: row.gross_amount,
    netAmount: row.net_amount,
    netCommissionAmount: row.net_commission_amount,
    netServiceFeeAmount: row.net_service_fee_amount,
  }));
}
