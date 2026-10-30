import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type FeedbackTone = "error" | "success" | "neutral" | "warning";

type FeedbackMessageProps = {
  children: ReactNode;
  className?: string;
  tone: FeedbackTone;
};

function FeedbackMessage({ children, className, tone }: FeedbackMessageProps) {
  const isError = tone === "error";

  return (
    <div
      aria-live={isError ? "assertive" : "polite"}
      className={cn(
        "rounded-md border px-3 py-2 text-sm leading-6",
        tone === "error" &&
          "border-destructive/35 bg-destructive/10 text-destructive",
        tone === "success" &&
          "border-success/25 bg-success/10 font-medium text-success",
        tone === "neutral" && "border-border bg-muted/45 text-muted-foreground",
        tone === "warning" && "border-warning/40 bg-warning/10 text-warning",
        className,
      )}
      role={isError ? "alert" : undefined}
    >
      {children}
    </div>
  );
}

export { FeedbackMessage };
