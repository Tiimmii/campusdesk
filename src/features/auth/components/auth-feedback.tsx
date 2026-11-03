import type { ReactNode } from "react";

import { FeedbackMessage } from "@/components/ui/feedback-message";
import { cn } from "@/lib/utils";

type AuthFeedbackProps = {
  children: ReactNode;
  tone: "error" | "success" | "neutral";
};

export function AuthFeedback({ children, tone }: AuthFeedbackProps) {
  return (
    <FeedbackMessage
      className={cn(
        "rounded-none px-4 py-3",
        tone === "error"
          ? "auth-feedback-error border-destructive/35 bg-destructive/10 text-destructive"
          : "auth-feedback-success border-ink/25 bg-field text-field-ink",
        tone === "neutral" &&
          "border-input bg-muted/40 text-muted-foreground dark:bg-muted/30",
      )}
      tone={tone}
    >
      {children}
    </FeedbackMessage>
  );
}
