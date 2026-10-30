"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchStudentFeeBalances,
  type BalanceListResult,
} from "@/features/finance/balance-list-query";
import {
  balanceListHref,
  type BalanceListParams,
} from "@/features/finance/balance-filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the balances table - mirrors use-student-list.ts
// exactly. Search/filter/pagination query Supabase directly from the browser
// (via the list_student_fee_balances RPC) instead of round-tripping through
// a Server Component re-render. URL kept in sync via history.replaceState.
export function useBalanceList({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: BalanceListParams;
  initialList: BalanceListResult;
}) {
  const [params, setParams] = useState(initialParams);
  const [searchInput, setSearchInput] = useState(initialParams.search);
  const [list, setList] = useState(initialList);
  const [isLoading, setIsLoading] = useState(false);
  const requestIdRef = useRef(0);
  const searchDebounceRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current);
      }
    },
    [],
  );

  function runFetch(nextParams: BalanceListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchStudentFeeBalances(supabase, tenantId, tenantSlug, nextParams)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setList(result);
        // fetchStudentFeeBalances self-corrects to page 1 when the
        // requested page is past the end of the result set - keep the
        // hook's own params (and the URL/pagination UI) in sync with
        // whatever page was actually returned.
        if (result.page !== nextParams.page) {
          setParams((current) => ({ ...current, page: result.page }));
        }
      })
      .catch(() => {
        // Keep showing the last good list rather than clearing the table.
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });

    window.history.replaceState(
      null,
      "",
      balanceListHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<BalanceListParams>) {
    const next = { ...params, ...overrides };
    setParams(next);
    runFetch(next);
  }

  function setSearch(value: string) {
    setSearchInput(value);
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      applyParams({ search: value.trim(), page: 1 });
    }, SEARCH_DEBOUNCE_MS);
  }

  function setStatus(value: string) {
    applyParams({ status: value, page: 1 });
  }

  function setDepartmentId(value: string) {
    applyParams({ departmentId: value, page: 1 });
  }

  function setAcademicLevelId(value: string) {
    applyParams({ academicLevelId: value, page: 1 });
  }

  function setBalanceStatus(value: string) {
    applyParams({ balanceStatus: value, page: 1 });
  }

  function setPage(value: number) {
    applyParams({ page: value });
  }

  function setPageSize(value: number) {
    applyParams({ pageSize: value, page: 1 });
  }

  function reset() {
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearchInput("");
    applyParams({
      search: "",
      status: "all",
      departmentId: "all",
      academicLevelId: "all",
      balanceStatus: "all",
      page: 1,
    });
  }

  function refetch() {
    runFetch(params);
  }

  return {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setStatus,
    setDepartmentId,
    setAcademicLevelId,
    setBalanceStatus,
    setPage,
    setPageSize,
    reset,
    refetch,
  };
}
