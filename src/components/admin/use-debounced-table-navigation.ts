"use client";

import { useCallback, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";

const DEBOUNCE_DELAY_MS = 350;

// Shared client-table navigation mechanics (search debounce, immediate
// filter/page navigation, manual refresh) extracted from the Platform access
// request table so every admin table gets identical behavior. Data fetching
// stays entirely server-side: this only controls when router.replace()/
// router.refresh() fire, which re-runs the existing RLS-scoped server query.
export function useDebouncedTableNavigation() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const timeoutRef = useRef<number | null>(null);

  const clearPendingNavigation = useCallback(() => {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  useEffect(() => clearPendingNavigation, [clearPendingNavigation]);

  const replace = useCallback(
    (href: string) => {
      clearPendingNavigation();
      startTransition(() => {
        router.replace(href);
      });
    },
    [clearPendingNavigation, router],
  );

  const replaceDebounced = useCallback(
    (href: string) => {
      clearPendingNavigation();
      timeoutRef.current = window.setTimeout(() => {
        timeoutRef.current = null;
        startTransition(() => {
          router.replace(href);
        });
      }, DEBOUNCE_DELAY_MS);
    },
    [clearPendingNavigation, router],
  );

  const refresh = useCallback(() => {
    clearPendingNavigation();
    startTransition(() => {
      router.refresh();
    });
  }, [clearPendingNavigation, router]);

  return { isPending, replace, replaceDebounced, refresh };
}
