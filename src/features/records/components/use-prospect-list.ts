"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchProspectList,
  type ProspectListResult,
} from "@/features/records/prospect-list-query";
import {
  prospectListHref,
  type ProspectListParams,
} from "@/features/records/prospect-filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the Prospect table - mirrors use-staff-list.ts.
export function useProspectList({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: ProspectListParams;
  initialList: ProspectListResult;
}) {
  const [params, setParams] = useState(initialParams);
  const [searchInput, setSearchInput] = useState(initialParams.search);
  const [list, setList] = useState(initialList);
  const [isLoading, setIsLoading] = useState(false);
  const requestIdRef = useRef(0);
  const searchDebounceRef = useRef<number | null>(null);
  const hasInteractedRef = useRef(false);

  useEffect(
    () => () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current);
      }
    },
    [],
  );

  // See use-student-list.ts's identical effect for the full rationale:
  // useState(initialList) only seeds on first mount, so a bulk import
  // completing (via BulkImportPoller's router.refresh()) never reached this
  // table without this resync, even though the job card next to it updated
  // fine. Skipped once the user has made their own search/filter/sort/page
  // choice, so their own params keep owning the list.
  useEffect(() => {
    if (hasInteractedRef.current) return;
    setList(initialList);
  }, [initialList]);

  function runFetch(nextParams: ProspectListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchProspectList(supabase, tenantId, nextParams)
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
      prospectListHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<ProspectListParams>) {
    hasInteractedRef.current = true;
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

  function setSort(value: ProspectListParams["sort"]) {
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
