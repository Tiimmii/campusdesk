"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const POLL_INTERVAL_MS = 4000;

// Auto-refreshes the page while at least one bulk-import job is still
// queued/processing, so job cards move to their next status (and a large
// import's final invited/skipped/failed counts show up) without the user
// manually clicking Refresh. Stops the moment nothing is active - never
// polls in the background once every job has reached a terminal state.
//
// Renders nothing; router.refresh() re-fetches this page's Server
// Component output without resetting client-side state elsewhere on the
// page (an open dialog, unsaved form input, etc. survive a refresh).
export function BulkImportPoller({ active }: { active: boolean }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return;

    const interval = setInterval(() => {
      router.refresh();
    }, POLL_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [active, router]);

  return null;
}
