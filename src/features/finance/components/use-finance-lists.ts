"use client";

import { useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchFeeCategories,
  fetchFeeStructures,
  fetchPaymentCategories,
  type FeeStructureRow,
  type FinanceCategoryRow,
} from "@/features/finance/finance-list-query";

// Client-side data source for the three Finance lists: after a mutation
// succeeds, refetch directly from Supabase in the browser (RLS-scoped, same
// as the server-rendered initial load - see finance-list-query.ts) instead
// of depending on revalidatePath()/a full Server Component re-render. Seeded
// with the server-fetched props for first paint, matching this codebase's
// established client-side-table-fetching pattern (see use-staff-list.ts).
export function useFinanceLists({
  tenantId,
  initialFeeCategories,
  initialPaymentCategories,
  initialFeeStructures,
}: {
  tenantId: string;
  initialFeeCategories: FinanceCategoryRow[];
  initialPaymentCategories: FinanceCategoryRow[];
  initialFeeStructures: FeeStructureRow[];
}) {
  const [feeCategories, setFeeCategories] = useState(initialFeeCategories);
  const [paymentCategories, setPaymentCategories] = useState(
    initialPaymentCategories,
  );
  const [feeStructures, setFeeStructures] = useState(initialFeeStructures);

  async function refetchFeeCategories() {
    const supabase = createBrowserSupabaseClient();
    setFeeCategories(await fetchFeeCategories(supabase, tenantId));
  }

  async function refetchPaymentCategories() {
    const supabase = createBrowserSupabaseClient();
    setPaymentCategories(await fetchPaymentCategories(supabase, tenantId));
  }

  async function refetchFeeStructures() {
    const supabase = createBrowserSupabaseClient();
    setFeeStructures(await fetchFeeStructures(supabase, tenantId));
  }

  return {
    feeCategories,
    paymentCategories,
    feeStructures,
    refetchFeeCategories,
    refetchPaymentCategories,
    refetchFeeStructures,
  };
}
