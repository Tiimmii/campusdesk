"use client";

import { useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchBroadcastHistory,
  type BroadcastHistoryParams,
  type BroadcastHistoryResult,
} from "@/features/broadcasts/history-query";

const DEFAULT_PARAMS: BroadcastHistoryParams = { page: 1, pageSize: 10 };

// Client-side data source, matching use-broadcast-credit-ledger.ts's own
// pattern - no search/filter exists for this list (AC3 only asks for a
// paginated history), so this hook is a deliberately smaller subset.
export function useBroadcastHistory({
  tenantId,
  initialResult,
}: {
  tenantId: string;
  initialResult: BroadcastHistoryResult;
}) {
  const [params, setParams] = useState<BroadcastHistoryParams>(
    initialResult
      ? { page: initialResult.page, pageSize: initialResult.pageSize }
      : DEFAULT_PARAMS,
  );
  const [result, setResult] = useState(initialResult);
  const [isLoading, setIsLoading] = useState(false);

  function runFetch(nextParams: BroadcastHistoryParams) {
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchBroadcastHistory(supabase, tenantId, nextParams)
      .then(setResult)
      .catch(() => {
        // Keep showing the last good result rather than clearing the table.
      })
      .finally(() => setIsLoading(false));
  }

  function setPage(value: number) {
    const next = { ...params, page: value };
    setParams(next);
    runFetch(next);
  }

  return { result, isLoading, setPage };
}
