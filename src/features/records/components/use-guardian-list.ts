"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchGuardianList,
  type GuardianListResult,
} from "@/features/records/guardian-list-query";
import {
  guardianListHref,
  type GuardianListParams,
} from "@/features/records/guardian-filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the Guardian table - mirrors use-staff-list.ts.
export function useGuardianList({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: GuardianListParams;
  initialList: GuardianListResult;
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

  function runFetch(nextParams: GuardianListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchGuardianList(supabase, tenantId, nextParams)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setList(result);
      })
      .catch(() => {
        // Keep showing the last good list.
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });

    window.history.replaceState(
      null,
      "",
      guardianListHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<GuardianListParams>) {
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

  function setSort(value: GuardianListParams["sort"]) {
    applyParams({ sort: value, page: 1 });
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
    applyParams({ search: "", status: "all", sort: "recent", page: 1 });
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
    setSort,
    setPage,
    setPageSize,
    reset,
    refetch,
  };
}
