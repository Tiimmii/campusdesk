import * as React from "react";

import { cn } from "@/lib/utils";

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "rounded-md bg-muted animate-pulse motion-reduce:animate-none motion-reduce:opacity-70",
        className,
      )}
      data-motion-note="prefers-reduced-motion"
      {...props}
    />
  );
}

export { Skeleton };
