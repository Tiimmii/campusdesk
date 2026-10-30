"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { AcademicStructureListResult } from "@/features/academic-structure/academic-structure-list-query";
import {
  academicStructureListHref,
  type AcademicStructureListParams,
} from "@/features/academic-structure/filters";

const SEARCH_DEBOUNCE_MS = 350;

// Generic client-side data source shared by all five Academic Structure
// sections (Sessions/Terms/Levels/Departments/Subjects) - they all share
// the same AcademicStructureListParams shape (search/status/page/pageSize,
// plus a "section" tab that's a real navigation, not client state here), so
// one hook parameterized by which fetch function to call avoids five
// near-duplicate copies. Mirrors use-staff-list.ts.
export function useAcademicStructureList<TRow>({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
  fetchList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: AcademicStructureListParams;
  initialList: AcademicStructureListResult<TRow>;
  fetchList: (
    supabase: ReturnType<typeof createBrowserSupabaseClient>,
    tenantId: string,
    params: AcademicStructureListParams,
  ) => Promise<AcademicStructureListResult<TRow>>;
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

  // Bug fix: list/params only ever came from the initial useState seed -
  // a parent Server Component re-render (e.g. router.refresh() after
  // saving a create/edit form elsewhere on the page - see
  // academic-structure-record-form.tsx) produces fresh initialList/
  // initialParams props, but without this, that fresh data was silently
  // dropped and the table kept showing whatever it last fetched
  // client-side, making a successful save look like it didn't save at
  // all. Only fires when the server actually hands down new data, not on
  // every render (initialList/initialParams keep the same reference
  // otherwise), so it never fights with this hook's own client-driven
  // search/filter/page updates.
  useEffect(() => {
    setParams(initialParams);
    setSearchInput(initialParams.search);
    setList(initialList);
  }, [initialList, initialParams]);

  function runFetch(nextParams: AcademicStructureListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchList(supabase, tenantId, nextParams)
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
      academicStructureListHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<AcademicStructureListParams>) {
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

  function setCategoryId(value: string) {
    applyParams({ categoryId: value, page: 1 });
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
    applyParams({ search: "", status: "all", categoryId: "", page: 1 });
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
    setCategoryId,
    setPage,
    setPageSize,
    reset,
    refetch,
  };
}
