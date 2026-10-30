"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

// Platform platform revenue visibility (s15-support, 2026-09-03). Mirrors
// export-ledger-dialog.tsx's own plain start/end <input type="date"> pair
// (there is no separate reusable date-range component to import - that
// dialog builds its two inputs inline too) but URL-driven rather than
// dialog-local state, since this filters a server-rendered page
// (mirroring /platform/analytics's own server-rendered shape, Task 3.1),
// not a client-fetched table.
export function PlatformRevenueDateFilter({
  basePath,
  initialDateFrom,
  initialDateTo,
}: {
  basePath: string;
  initialDateFrom: string;
  initialDateTo: string;
}) {
  const router = useRouter();
  const [dateFrom, setDateFrom] = useState(initialDateFrom);
  const [dateTo, setDateTo] = useState(initialDateTo);
  const [rangeError, setRangeError] = useState<string | null>(null);

  // Code review fix: the inputs previously only ever read initialDateFrom/
  // initialDateTo at mount. A navigation that changes the URL without
  // going through this component's own Apply/Clear buttons (browser back/
  // forward, a shared/bookmarked link) re-rendered the server page with
  // new data while these fields kept showing stale local values.
  useEffect(() => {
    setDateFrom(initialDateFrom);
    setDateTo(initialDateTo);
  }, [initialDateFrom, initialDateTo]);

  function applyFilter() {
    if (dateFrom && dateTo && dateFrom > dateTo) {
      setRangeError("Start date must be on or before the end date.");
      return;
    }
    setRangeError(null);
    const params = new URLSearchParams();
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    const query = params.toString();
    router.push(query ? `${basePath}?${query}` : basePath);
  }

  function clearFilter() {
    setDateFrom("");
    setDateTo("");
    setRangeError(null);
    router.push(basePath);
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm font-medium">
          From (optional)
          <input
            className={inputClass}
            onChange={(event) => {
              setDateFrom(event.target.value);
              setRangeError(null);
            }}
            type="date"
            value={dateFrom}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          To (optional)
          <input
            className={inputClass}
            onChange={(event) => {
              setDateTo(event.target.value);
              setRangeError(null);
            }}
            type="date"
            value={dateTo}
          />
        </label>
        <button
          className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90"
          onClick={applyFilter}
          type="button"
        >
          Apply
        </button>
        {initialDateFrom || initialDateTo ? (
          <button
            className="h-10 rounded-md border border-input bg-background px-4 text-sm font-medium transition-colors hover:bg-muted"
            onClick={clearFilter}
            type="button"
          >
            Clear
          </button>
        ) : null}
      </div>
      {rangeError ? (
        <p className="text-xs text-destructive">{rangeError}</p>
      ) : null}
    </div>
  );
}
