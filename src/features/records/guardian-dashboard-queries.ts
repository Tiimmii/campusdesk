import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export type LinkedStudent = {
  studentId: string;
  firstName: string;
  lastName: string;
  academicLevelName: string | null;
  departmentName: string | null;
  status: string;
  relationshipLabel: string;
  isPrimaryContact: boolean;
};

// Self-service (auth.uid()) reads for the parent/guardian dashboard - each
// wraps one of the RPCs added in 000122. Errors degrade to an empty list
// rather than throwing: a guardian actor with no resolvable guardian
// account (shouldn't happen for a real parent_guardian membership, but not
// worth a hard 500 if it ever does) simply sees an empty dashboard section,
// matching this codebase's established settleOrNull-style leniency for
// dashboard/analytics reads.
export async function getOwnLinkedStudents(
  tenantId: string,
  tenantSlug: string,
): Promise<LinkedStudent[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("get_own_linked_students", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
  });

  if (error) {
    return [];
  }

  return (
    (data ?? []) as Array<{
      student_id: string;
      first_name: string;
      last_name: string;
      academic_level_name: string | null;
      department_name: string | null;
      status: string;
      relationship_label: string;
      is_primary_contact: boolean;
    }>
  ).map((row) => ({
    studentId: row.student_id,
    firstName: row.first_name,
    lastName: row.last_name,
    academicLevelName: row.academic_level_name,
    departmentName: row.department_name,
    status: row.status,
    relationshipLabel: row.relationship_label,
    isPrimaryContact: row.is_primary_contact,
  }));
}

export type LinkedStudentFeeSummary = {
  studentId: string;
  amountDue: number;
  amountPaid: number;
  balanceDue: number;
  balanceStatus: string;
};

export async function getOwnLinkedStudentsFeeSummary(
  tenantId: string,
  tenantSlug: string,
): Promise<LinkedStudentFeeSummary[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_linked_students_fee_summary",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    return [];
  }

  return (
    (data ?? []) as Array<{
      student_id: string;
      amount_due: number;
      amount_paid: number;
      balance_due: number;
      balance_status: string;
    }>
  ).map((row) => ({
    studentId: row.student_id,
    amountDue: row.amount_due,
    amountPaid: row.amount_paid,
    balanceDue: row.balance_due,
    balanceStatus: row.balance_status,
  }));
}

export type LinkedStudentFeeCategoryNextInstallmentRow = {
  studentId: string;
  feeCategoryId: string;
  feeCategoryName: string;
  balanceDue: number;
  nextInstallmentAmount: number;
};

export async function getOwnLinkedStudentsFeeCategoryNextInstallments(
  tenantId: string,
  tenantSlug: string,
): Promise<LinkedStudentFeeCategoryNextInstallmentRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_linked_students_fee_category_next_installments",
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
      balance_due: number;
      next_installment_amount: number;
    }>
  ).map((row) => ({
    studentId: row.student_id,
    feeCategoryId: row.fee_category_id,
    feeCategoryName: row.fee_category_name,
    balanceDue: row.balance_due,
    nextInstallmentAmount: row.next_installment_amount,
  }));
}

export type LinkedStudentPublishedResult = {
  studentId: string;
  studentName: string;
  assessmentId: string;
  assessmentTitle: string;
  totalScore: number | null;
  maxPossibleScore: number;
  passingScore: number | null;
  submittedAt: string;
  resultsPublishedAt: string;
};

export async function listOwnLinkedStudentsPublishedResults(
  tenantId: string,
  tenantSlug: string,
): Promise<LinkedStudentPublishedResult[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_own_linked_students_published_results",
    { p_tenant_id: tenantId, p_tenant_slug: tenantSlug },
  );

  if (error) {
    return [];
  }

  return (
    (data ?? []) as Array<{
      student_id: string;
      student_name: string;
      assessment_id: string;
      assessment_title: string;
      total_score: number | null;
      max_possible_score: number;
      passing_score: number | null;
      submitted_at: string;
      results_published_at: string;
    }>
  ).map((row) => ({
    studentId: row.student_id,
    studentName: row.student_name,
    assessmentId: row.assessment_id,
    assessmentTitle: row.assessment_title,
    totalScore: row.total_score,
    maxPossibleScore: row.max_possible_score,
    passingScore: row.passing_score,
    submittedAt: row.submitted_at,
    resultsPublishedAt: row.results_published_at,
  }));
}
