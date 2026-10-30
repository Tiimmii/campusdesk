"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

// Selection is scoped to whatever row ids are currently rendered (one page
// of results) - there is no "select all matching filters" mode. Resetting on
// `resetKey` change (page/filter/search navigation) avoids a stale selection
// silently acting on rows the user can no longer see.
export function useBulkRowSelection(visibleIds: string[], resetKey: string) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelectedIds(new Set());
  }, [resetKey]);

  const visibleIdSet = useMemo(() => new Set(visibleIds), [visibleIds]);
  const selectedVisibleCount = useMemo(
    () => [...selectedIds].filter((id) => visibleIdSet.has(id)).length,
    [selectedIds, visibleIdSet],
  );

  const allSelected =
    visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const someSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < visibleIds.length;

  const toggle = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const toggleAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  }, [allSelected, visibleIds]);

  const clear = useCallback(() => setSelectedIds(new Set()), []);

  return {
    selectedIds: [...selectedIds].filter((id) => visibleIdSet.has(id)),
    isSelected: (id: string) => selectedIds.has(id),
    allSelected,
    someSelected,
    toggle,
    toggleAll,
    clear,
  };
}
