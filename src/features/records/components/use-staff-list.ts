"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchStaffList,
  type StaffListResult,
} from "@/features/records/staff-list-query";
import {
  staffListHref,
  type StaffListParams,
} from "@/features/records/staff-filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the Staff table: search/filter/pagination
// query Supabase directly from the browser (RLS-scoped, same as the server
// query - see staff-list-query.ts) instead of round-tripping through a
// Server Component re-render on every interaction. The URL is kept in sync
// via history.replaceState (not router.replace) so links stay shareable
// without triggering a Next.js navigation/RSC refetch. Mutations (archive,
// delete, bulk actions) still go through Server Actions as before; they
// call refetch() afterward to pick up the change.
export function useStaffList({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: StaffListParams;
  initialList: StaffListResult;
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

  function runFetch(nextParams: StaffListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchStaffList(supabase, tenantId, nextParams)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setList(result);
      })
      .catch(() => {
        // Keep showing the last good list rather than clearing the table;
        // callers can surface their own toast by checking isLoading settling
        // without a corresponding list change if they need to.
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });

    window.history.replaceState(
      null,
      "",
      staffListHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<StaffListParams>) {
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

  function setDepartmentId(value: string) {
    applyParams({ departmentId: value, page: 1 });
  }

  function setSort(value: StaffListParams["sort"]) {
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
    applyParams({
      search: "",
      status: "all",
      departmentId: "all",
      sort: "recent",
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
    setSort,
    setPage,
    setPageSize,
    reset,
    refetch,
  };
}
