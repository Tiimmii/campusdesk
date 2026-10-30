// Shared between the server-rendered initial load (finance-queries.ts) and
// the client-side refetch used after a mutation succeeds (use-finance-lists.ts).
// Deliberately has no "server-only" guard - it must be importable from a
// "use client" file. Unpaginated on purpose, mirroring
// academic-structure-list-query.ts's fetchLevelCategories: these are small
// tenant-owned catalogs (fee categories, payment categories, fee
// structures), not a browsable/searchable listing.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type FinanceCategoryRow = {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  updatedAt: string;
};

export type FeeStructureRow = {
  id: string;
  tenantId: string;
  feeCategoryId: string;
  feeCategoryName: string;
  name: string;
  amount: number;
  academicSessionId: string | null;
  academicSessionName: string | null;
  academicTermId: string | null;
  academicTermName: string | null;
  academicLevelId: string | null;
  academicLevelName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: "active" | "archived";
  updatedAt: string;
};

export async function fetchFeeCategories(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<FinanceCategoryRow[]> {
  const { data, error } = await supabase
    .from("fee_categories")
    .select("id, tenant_id, name, description, status, updated_at")
    .eq("tenant_id", tenantId)
    .order("name");
  if (error) throw new Error("FINANCE_FEE_CATEGORIES_LIST_FAILED");
  return (data ?? []).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    description: row.description,
    status: row.status,
    updatedAt: row.updated_at,
  }));
}

export async function fetchPaymentCategories(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<FinanceCategoryRow[]> {
  const { data, error } = await supabase
    .from("payment_categories")
    .select("id, tenant_id, name, description, status, updated_at")
    .eq("tenant_id", tenantId)
    .order("name");
  if (error) throw new Error("FINANCE_PAYMENT_CATEGORIES_LIST_FAILED");
  return (data ?? []).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    description: row.description,
    status: row.status,
    updatedAt: row.updated_at,
  }));
}

export type FeeCategoryPaymentPlanRow = {
  feeCategoryId: string;
  installmentPercentages: number[];
};

// Story 11.4: staff-facing read of each fee category's configured
// installment split - a category absent from this list has no row at all
// (defaults to pay-in-full everywhere it's read), not a row of [100].
export async function fetchFeeCategoryPaymentPlans(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<FeeCategoryPaymentPlanRow[]> {
  const { data, error } = await supabase
    .from("fee_category_payment_plans")
    .select("fee_category_id, installment_percentages")
    .eq("tenant_id", tenantId);
  if (error) throw new Error("FINANCE_FEE_CATEGORY_PAYMENT_PLANS_LIST_FAILED");
  return (data ?? []).map((row) => ({
    feeCategoryId: row.fee_category_id,
    installmentPercentages: row.installment_percentages,
  }));
}

export async function fetchFeeStructures(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<FeeStructureRow[]> {
  const { data, error } = await supabase
    .from("fee_structures")
    .select(
      "id, tenant_id, fee_category_id, name, amount, status, updated_at, academic_session_id, academic_term_id, academic_level_id, department_id, fee_categories!fee_structures_tenant_category_fk(name), academic_sessions(name), academic_terms(name), academic_levels(name), departments(name)",
    )
    .eq("tenant_id", tenantId)
    .order("name");
  if (error) throw new Error("FINANCE_FEE_STRUCTURES_LIST_FAILED");
  return (
    (data ?? []) as unknown as Array<{
      id: string;
      tenant_id: string;
      fee_category_id: string;
      name: string;
      amount: number;
      status: "active" | "archived";
      updated_at: string;
      academic_session_id: string | null;
      academic_term_id: string | null;
      academic_level_id: string | null;
      department_id: string | null;
      fee_categories: { name: string } | null;
      academic_sessions: { name: string } | null;
      academic_terms: { name: string } | null;
      academic_levels: { name: string } | null;
      departments: { name: string } | null;
    }>
  ).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    feeCategoryId: row.fee_category_id,
    feeCategoryName: row.fee_categories?.name ?? "Unknown category",
    name: row.name,
    amount: row.amount,
    academicSessionId: row.academic_session_id,
    academicSessionName: row.academic_sessions?.name ?? null,
    academicTermId: row.academic_term_id,
    academicTermName: row.academic_terms?.name ?? null,
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_levels?.name ?? null,
    departmentId: row.department_id,
    departmentName: row.departments?.name ?? null,
    status: row.status,
    updatedAt: row.updated_at,
  }));
}
