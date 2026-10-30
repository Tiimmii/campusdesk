"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchAuditLogList,
  type AuditLogListResult,
  type AuditLogScope,
} from "@/features/audit/audit-log-query";
import {
  auditLogListHref,
  resetAuditLogListParams,
  MAX_SEARCH_LENGTH,
  type AuditLogListParams,
} from "@/features/audit/filters";

const SEARCH_DEBOUNCE_MS = 350;

// Client-side data source for the audit log table - mirrors
// use-platform-access-request-list.ts's debounced-search/URL-sync pattern,
// widened to AC1's full filter set. basePath lets one hook implementation
// serve both /[tenantSlug]/audit and /platform/audit (their href shape is
// otherwise identical).
export function useAuditLogList({
  basePath,
  scope,
  initialParams,
  initialList,
}: {
  basePath: string;
  scope: AuditLogScope;
  initialParams: AuditLogListParams;
  initialList: AuditLogListResult;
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

  function runFetch(nextParams: AuditLogListParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchAuditLogList(supabase, scope, nextParams)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setList(result);
      })
      .catch(() => {
        // Code review fix (Blind Hunter): a failed refetch previously gave
        // no feedback at all - the user just saw stale data with no
        // indication anything went wrong. Still keeps showing the last
        // good list (no destructive UI change), but now says so.
        if (requestId === requestIdRef.current) {
          toast.error("Couldn't load audit events. Showing the last results.");
        }
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });

    window.history.replaceState(
      null,
      "",
      auditLogListHref(basePath, nextParams),
    );
  }

  function applyParams(overrides: Partial<AuditLogListParams>) {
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
      // Code review fix (Edge Case Hunter): parseAuditLogListParams caps
      // search length on the initial SSR load, but this client-driven path
      // never re-applied the same cap - an arbitrarily long value could be
      // sent to ilike and written unbounded into the URL on every refetch.
      applyParams({
        search: value.trim().slice(0, MAX_SEARCH_LENGTH),
        page: 1,
      });
    }, SEARCH_DEBOUNCE_MS);
  }

  function setFilter<K extends keyof AuditLogListParams>(
    key: K,
    value: AuditLogListParams[K],
  ) {
    applyParams({ [key]: value, page: 1 } as Partial<AuditLogListParams>);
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
    const resetParams = resetAuditLogListParams();
    setSearchInput(resetParams.search);
    applyParams(resetParams);
  }

  return {
    params,
    searchInput,
    list,
    isLoading,
    setSearch,
    setFilter,
    setPage,
    setPageSize,
    reset,
  };
}
