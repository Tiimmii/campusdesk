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
        "rounded-lg px-4 py-3 shadow-sm",
        tone === "error"
          ? "auth-feedback-error border-destructive/35 bg-destructive/10 text-destructive"
          : "auth-feedback-success border-[#115E59]/20 bg-[#115E59]/10 text-[#115E59] dark:border-[#D97706]/35 dark:bg-[#D97706]/15 dark:text-[#FBBF24]",
        tone === "neutral" &&
          "border-input bg-muted/40 text-muted-foreground dark:bg-muted/30",
      )}
      tone={tone}
    >
      {children}
    </FeedbackMessage>
  );
}
