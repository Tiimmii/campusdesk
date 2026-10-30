"use client";

import { useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

type Mode = "manual" | "scan" | "fingerprint";

// URL-backed (docs/rendering-and-interaction-patterns.md), matching
// AttendanceSlotPicker's own convention - preserves the current slot's
// query params, only toggling `mode`, so switching modes never loses the
// picked subject/level/department/date.
export function AttendanceModeToggle({
  tenantSlug,
  mode,
  canUseFingerprint,
}: {
  tenantSlug: string;
  mode: Mode;
  canUseFingerprint: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // User-reported bug: switching tabs gave zero visual feedback while the
  // server re-rendered the page for the new mode - same root cause and
  // same fix as AttendanceSlotPicker's own "Load class" button, this
  // codebase's established useTransition pattern for a router.push that
  // triggers a slow RSC refetch.
  const [isPending, startTransition] = useTransition();

  function setMode(next: Mode) {
    if (next === mode) return;
    const params = new URLSearchParams(searchParams.toString());
    if (next === "manual") {
      params.delete("mode");
    } else {
      params.set("mode", next);
    }
    startTransition(() => {
      router.push(`/${tenantSlug}/attendance?${params.toString()}`);
    });
  }

  return (
    <div className="flex items-center gap-2">
      <div
        aria-busy={isPending}
        className={cn(
          "inline-flex rounded-md border",
          isPending && "opacity-60",
        )}
        role="tablist"
      >
        <button
          aria-selected={mode === "manual"}
          className={cn(
            "rounded-l-md px-3 py-1.5 text-xs font-medium",
            mode === "manual"
              ? "bg-primary text-primary-foreground"
              : "bg-background text-muted-foreground hover:bg-accent",
          )}
          disabled={isPending}
          onClick={() => setMode("manual")}
          role="tab"
          type="button"
        >
          Manual
        </button>
        <button
          aria-selected={mode === "scan"}
          className={cn(
            "px-3 py-1.5 text-xs font-medium",
            !canUseFingerprint && "rounded-r-md",
            mode === "scan"
              ? "bg-primary text-primary-foreground"
              : "bg-background text-muted-foreground hover:bg-accent",
          )}
          disabled={isPending}
          onClick={() => setMode("scan")}
          role="tab"
          type="button"
        >
          Scan QR
        </button>
        {canUseFingerprint ? (
          <button
            aria-disabled="true"
            className="flex items-center gap-1.5 rounded-r-md px-3 py-1.5 text-xs font-medium text-muted-foreground/60 cursor-not-allowed"
            disabled
            role="tab"
            title="Fingerprint scanning needs compatible hardware integration, which isn't set up yet."
            type="button"
          >
            Fingerprint
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Coming soon
            </span>
          </button>
        ) : null}
      </div>
      {isPending ? <Spinner aria-hidden="true" label="Loading" /> : null}
    </div>
  );
}
