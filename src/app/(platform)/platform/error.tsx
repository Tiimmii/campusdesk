"use client";

import { useEffect } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export default function PlatformError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error("[Platform] Route error:", error);
    } else if (error.digest) {
      console.error("[Platform] Route error digest:", error.digest);
    }
  }, [error]);

  return (
    <div className="p-6 flex flex-col gap-4 max-w-md">
      <h2 className="text-lg font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground">
        An unexpected error occurred in this Platform surface. Try again or return
        to the workspace.
      </p>
      <div className="flex gap-3">
        <Button onClick={reset} variant="default" size="sm">
          Try again
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href="/platform">Back to Platform</Link>
        </Button>
      </div>
    </div>
  );
}
