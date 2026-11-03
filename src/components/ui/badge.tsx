import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-sm border px-2 py-1 text-xs font-semibold transition-colors",
  {
    variants: {
      variant: {
        // Story 8.1: token-driven instead of hardcoded per-theme hex pairs.
        // --primary/--success already resolve to different values under
        // the .dark class, so a single token-based className now handles
        // both themes automatically - no separate dark: literal needed.
        default: "border-primary/25 bg-primary/10 text-primary",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border bg-background text-foreground",
        muted: "border-border bg-muted text-muted-foreground",
        destructive: "border-destructive/20 bg-destructive/10 text-destructive",
        success: "border-success/25 bg-success/10 text-success",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant, className }))} {...props} />
  );
}

export { Badge, badgeVariants };
