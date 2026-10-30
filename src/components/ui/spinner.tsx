import * as React from "react";

import { cn } from "@/lib/utils";

type SpinnerProps = React.HTMLAttributes<HTMLSpanElement> & {
  label?: string;
};

function Spinner({ className, label = "Loading", ...props }: SpinnerProps) {
  return (
    <span
      aria-label={label}
      className={cn(
        "inline-block size-4 rounded-full border-2 border-current border-t-transparent animate-spin motion-reduce:animate-none",
        className,
      )}
      role="status"
      {...props}
    >
      <span className="sr-only">{label}</span>
    </span>
  );
}

export { Spinner };
