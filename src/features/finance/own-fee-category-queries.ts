import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type OwnStudentFeeSummary = {
  studentId: string;
  amountDue: number;
  amountPaid: number;
  balanceDue: number;
  balanceStatus: string;
};

// Extracted from its previous inline call site (StudentDashboard,
// page.tsx) so /my-fees can share the exact same read instead of
// duplicating the raw .rpc() call.
export async function getOwnStudentFeeSummary(
  tenantId: string,
  tenantSlug: string,
): Promise<OwnStudentFeeSummary | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("get_own_student_fee_summary", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
  });

  if (error) {
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return null;
  }

  return {
    studentId: row.student_id,
    amountDue: row.amount_due,
    amountPaid: row.amount_paid,
    balanceDue: row.balance_due,
    balanceStatus: row.balance_status,
  };
}

export type OwnFeeCategoryBreakdownRow = {
  feeCategoryId: string;
  feeCategoryName: string;
  amountDue: number;
};

// Due-only breakdown by fee category - see 000124's own header for why the
// paid side stays aggregate-only (payments carry no fee_category_id, so
// there is no real per-category paid figure to show without fabricating
// one via an allocation algorithm).
export async function getOwnStudentFeeCategoryBreakdown(
  tenantId: string,
  tenantSlug: string,
): Promise<OwnFeeCategoryBreakdownRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_student_fee_category_breakdown",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    return [];
  }

  return (
    (data ?? []) as Array<{
      fee_category_id: string;
      fee_category_name: string;
      amount_due: number;
    }>
  ).map((row) => ({
    feeCategoryId: row.fee_category_id,
    feeCategoryName: row.fee_category_name,
    amountDue: row.amount_due,
  }));
}

export type OwnFeeCategoryNextInstallmentRow = {
  feeCategoryId: string;
  feeCategoryName: string;
  balanceDue: number;
  nextInstallmentAmount: number;
};

// Story 11.4: what the payer actually sees on a "Pay [Category]" button -
// the exact figure initiate_online_payment would charge if clicked, never
// computed client-side. Only outstanding categories are returned - a fully
// paid one has nothing left to show a button for.
export async function getOwnStudentFeeCategoryNextInstallments(
  tenantId: string,
  tenantSlug: string,
): Promise<OwnFeeCategoryNextInstallmentRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_student_fee_category_next_installments",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    return [];
  }

  return (
    (data ?? []) as Array<{
      fee_category_id: string;
      fee_category_name: string;
      balance_due: number;
      next_installment_amount: number;
    }>
  ).map((row) => ({
    feeCategoryId: row.fee_category_id,
    feeCategoryName: row.fee_category_name,
    balanceDue: row.balance_due,
    nextInstallmentAmount: row.next_installment_amount,
  }));
}

export type LinkedStudentFeeCategoryBreakdownRow = {
  studentId: string;
  feeCategoryId: string;
  feeCategoryName: string;
  amountDue: number;
};

export async function getOwnLinkedStudentsFeeCategoryBreakdown(
  tenantId: string,
  tenantSlug: string,
): Promise<LinkedStudentFeeCategoryBreakdownRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_linked_students_fee_category_breakdown",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    return [];
  }

  return (
    (data ?? []) as Array<{
      student_id: string;
      fee_category_id: string;
      fee_category_name: string;
      amount_due: number;
    }>
  ).map((row) => ({
    studentId: row.student_id,
    feeCategoryId: row.fee_category_id,
    feeCategoryName: row.fee_category_name,
    amountDue: row.amount_due,
  }));
}
