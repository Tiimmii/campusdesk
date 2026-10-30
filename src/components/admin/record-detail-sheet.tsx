"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

// Purely client-driven: the caller owns open/edit-target state (no URL
// round trip), so closing is just a state update, not a navigation - see
// the s7-support hardening doc's "edit sidebar performance" theme for why
// this changed from a `?edit=<id>` Link/router.push pattern.
export function RecordDetailSheet({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Sheet
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {description ? (
            <SheetDescription>{description}</SheetDescription>
          ) : null}
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6">
          {children}
          {/* Keyboard/no-JS-friendly close affordance at the natural end of
              the form's tab order, in addition to the sheet's built-in X
              button/Escape/overlay-click - mirrors the "Cancel editing" link
              this panel replaced. */}
          <button
            className="text-sm font-medium text-muted-foreground underline-offset-4 hover:underline"
            onClick={onClose}
            type="button"
          >
            Cancel editing
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
