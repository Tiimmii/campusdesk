"use client";

import { useEffect, useRef, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchBroadcastCreditLedger,
  type BroadcastCreditLedgerResult,
} from "@/features/broadcast-credits/queries";
import {
  broadcastCreditLedgerHref,
  type BroadcastCreditLedgerParams,
} from "@/features/broadcast-credits/filters";

// Client-side data source for the broadcast credit balance/history: pagination
// queries Supabase directly from the browser (RLS-scoped, same as the server
// query - see queries.ts) instead of round-tripping through a Server
// Component re-render, matching this app's established client-side table
// fetching standard (see use-staff-list.ts). No search/filter/sort exist for
// this list (AC2 only asks for a paginated history), so this hook is a
// deliberately smaller subset of that pattern.
export function useBroadcastCreditLedger({
  tenantId,
  tenantSlug,
  initialParams,
  initialResult,
}: {
  tenantId: string;
  tenantSlug: string;
  initialParams: BroadcastCreditLedgerParams;
  initialResult: BroadcastCreditLedgerResult;
}) {
  const [params, setParams] = useState(initialParams);
  const [result, setResult] = useState(initialResult);
  const [isLoading, setIsLoading] = useState(false);
  const requestIdRef = useRef(0);
  const hasInteractedRef = useRef(false);

  // See use-staff-list.ts's identical effect for the full rationale: a
  // successful grant elsewhere on the page (revalidatePath on the Platform
  // side does not reach this client-fetched state) only shows up here via
  // an explicit refetch() call, but this resync covers a fresh
  // server-rendered navigation into the page.
  useEffect(() => {
    if (hasInteractedRef.current) return;
    setResult(initialResult);
  }, [initialResult]);

  function runFetch(nextParams: BroadcastCreditLedgerParams) {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchBroadcastCreditLedger(supabase, tenantId, nextParams)
      .then((next) => {
        if (requestId !== requestIdRef.current) return;
        setResult(next);
      })
      .catch(() => {
        // Keep showing the last good result rather than clearing the table.
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });

    window.history.replaceState(
      null,
      "",
      broadcastCreditLedgerHref(tenantSlug, nextParams),
    );
  }

  function applyParams(overrides: Partial<BroadcastCreditLedgerParams>) {
    hasInteractedRef.current = true;
    const next = { ...params, ...overrides };
    setParams(next);
    runFetch(next);
  }

  function setPage(value: number) {
    applyParams({ page: value });
  }

  function setPageSize(value: number) {
    applyParams({ pageSize: value, page: 1 });
  }

  function refetch() {
    runFetch(params);
  }

  return {
    params,
    result,
    isLoading,
    setPage,
    setPageSize,
    refetch,
  };
}
