"use client";

import { Button } from "@/components/ui/button";

export function BulkSelectionToolbar({
  selectedCount,
  onClear,
  children,
}: {
  selectedCount: number;
  onClear: () => void;
  children: React.ReactNode;
}) {
  if (selectedCount === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">
      <span className="font-medium">{selectedCount} selected</span>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      <Button
        className="ml-auto"
        onClick={onClear}
        size="sm"
        type="button"
        variant="ghost"
      >
        Clear selection
      </Button>
    </div>
  );
}
