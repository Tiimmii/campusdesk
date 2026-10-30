"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchPlatformTenantList,
  type PlatformTenantListResult,
} from "@/features/tenants/platform-tenant-list-query";
import {
  platformTenantListHref,
  resetPlatformTenantListParams,
  type PlatformTenantListParams,
} from "@/features/tenants/platform-tenant-filters";

const SEARCH_DEBOUNCE_MS = 350;

// Story 9.4: mirrors use-platform-access-request-list.ts exactly.
export function usePlatformTenantList({
  initialParams,
  initialList,
}: {
  initialParams: PlatformTenantListParams;
  initialList: PlatformTenantListResult;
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

  function runFetch(nextParams: PlatformTenantListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchPlatformTenantList(supabase, nextParams)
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

    window.history.replaceState(null, "", platformTenantListHref(nextParams));
  }

  function applyParams(overrides: Partial<PlatformTenantListParams>) {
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

  function setStatus(value: PlatformTenantListParams["status"]) {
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
    const resetParams = resetPlatformTenantListParams();
    setSearchInput(resetParams.search);
    applyParams(resetParams);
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
  };
}
