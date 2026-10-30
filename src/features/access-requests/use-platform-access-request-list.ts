"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchPlatformAccessRequestList,
  type PlatformAccessRequestListResult,
} from "@/features/access-requests/platform-access-request-list-query";
import {
  accessRequestListHref,
  resetAccessRequestListParams,
  type AccessRequestListParams,
} from "@/features/access-requests/platform-filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the Platform access-request table - mirrors
// use-staff-list.ts. Not tenant-scoped (platform-level query).
export function usePlatformAccessRequestList({
  initialParams,
  initialList,
}: {
  initialParams: AccessRequestListParams;
  initialList: PlatformAccessRequestListResult;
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

  function runFetch(nextParams: AccessRequestListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchPlatformAccessRequestList(supabase, nextParams)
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

    window.history.replaceState(null, "", accessRequestListHref(nextParams));
  }

  function applyParams(overrides: Partial<AccessRequestListParams>) {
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

  function setStatus(value: AccessRequestListParams["status"]) {
    applyParams({ status: value, page: 1 });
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
    const resetParams = resetAccessRequestListParams();
    setSearchInput(resetParams.search);
    applyParams(resetParams);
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
    setPage,
    setPageSize,
    reset,
    refetch,
  };
}
