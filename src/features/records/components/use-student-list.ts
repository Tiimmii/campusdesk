"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchStudentList,
  type StudentListResult,
} from "@/features/records/student-list-query";
import {
  studentListHref,
  type StudentListParams,
} from "@/features/records/filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the Student table - mirrors use-staff-list.ts.
// Search/filter/pagination query Supabase directly from the browser instead
// of round-tripping through a Server Component re-render. URL kept in sync
// via history.replaceState (not router.replace).
export function useStudentList({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: StudentListParams;
  initialList: StudentListResult;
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

  // BulkImportPoller's router.refresh() (and any other out-of-band server
  // re-render) hands this component a fresh initialList prop once a bulk
  // import completes - but useState(initialList) only seeds on first mount,
  // so without this the table kept showing stale rows even though the job
  // card next to it (which reads its job prop directly) updated fine. Only
  // auto-adopt the fresh list while the user hasn't made their own
  // search/filter/sort/page choice - once they have, their own params own
  // the list and this must not clobber it.
  useEffect(() => {
    if (hasInteractedRef.current) return;
    setList(initialList);
  }, [initialList]);

  function runFetch(nextParams: StudentListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchStudentList(supabase, tenantId, nextParams)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setList(result);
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
      studentListHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<StudentListParams>) {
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

  function setAcademicLevelId(value: string) {
    applyParams({ academicLevelId: value, page: 1 });
  }

  function setSort(value: StudentListParams["sort"]) {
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
      academicLevelId: "all",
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
    setAcademicLevelId,
    setSort,
    setPage,
    setPageSize,
    reset,
    refetch,
  };
}
