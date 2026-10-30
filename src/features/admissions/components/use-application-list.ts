"use client";
import { useEffect, useRef, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchApplicationList,
  type ApplicationListResult,
} from "@/features/admissions/application-list-query";
import {
  applicationListHref,
  type ApplicationListParams,
} from "@/features/admissions/application-filters";

export function useApplicationList({
  tenantId,
  tenantSlug,
  initialParams,
  initialList,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: ApplicationListParams;
  initialList: ApplicationListResult;
}) {
  const [params, setParams] = useState(initialParams);
  const [searchInput, setSearchInput] = useState(initialParams.search);
  const [list, setList] = useState(initialList);
  const [isLoading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const request = useRef(0);
  const mounted = useRef(true);
  const paramsRef = useRef(params);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current += 1;
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);
  function apply(overrides: Partial<ApplicationListParams>) {
    const next = { ...paramsRef.current, ...overrides };
    paramsRef.current = next;
    setParams(next);
    const id = ++request.current;
    setLoading(true);
    setError(null);
    fetchApplicationList(
      createBrowserSupabaseClient(),
      tenantId,
      next.periodId,
      next,
    )
      .then((value) => {
        if (mounted.current && id === request.current) setList(value);
      })
      .catch(() => {
        if (mounted.current && id === request.current)
          setError(
            "Applications could not be loaded. The previous results are still shown.",
          );
      })
      .finally(() => {
        if (mounted.current && id === request.current) setLoading(false);
      });
    window.history.replaceState(
      null,
      "",
      applicationListHref(tenantSlug, next),
    );
  }
  function setSearch(value: string) {
    setSearchInput(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => apply({ search: value.trim(), page: 1 }),
      350,
    );
  }
  const reset = () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setSearchInput("");
    apply({
      search: "",
      status: "all",
      eligibility: "all",
      missingFields: "all",
      assessmentState: "all",
      decisionState: "all",
      sort: "recent",
      page: 1,
    });
  };
  return {
    params,
    list,
    searchInput,
    isLoading,
    error,
    setSearch,
    apply,
    reset,
    refetch: () => apply({}),
  };
}
