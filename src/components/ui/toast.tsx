"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ToastTone = "success" | "error" | "neutral";

type ToastProps = {
  children: React.ReactNode;
  className?: string;
  dismissLabel?: string;
  onDismiss?: () => void;
  tone?: ToastTone;
};

function Toast({
  children,
  className,
  dismissLabel = "Dismiss notification",
  onDismiss,
  tone = "neutral",
}: ToastProps) {
  return (
    <div
      className={cn(
        "rounded-lg border bg-card px-4 py-3 text-sm shadow-sm transition duration-150 motion-reduce:transition-none",
        tone === "success" && "border-success/25 text-success",
        tone === "error" && "border-destructive/35 text-destructive",
        tone === "neutral" && "text-foreground",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">{children}</div>
        {onDismiss ? (
          <Button
            aria-label={dismissLabel}
            className="h-auto px-1 py-0 text-xs"
            onClick={onDismiss}
            type="button"
            variant="ghost"
          >
            dismiss
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ToastRegion({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      aria-live="polite"
      className={cn(
        "fixed bottom-4 right-4 z-50 grid w-[min(24rem,calc(100vw-2rem))] gap-2",
        className,
      )}
    >
      {children}
    </div>
  );
}

export { Toast, ToastRegion };
