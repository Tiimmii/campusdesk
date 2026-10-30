"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { Button } from "@/components/ui/button";

export default function TenantError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const params = useParams<{ tenantSlug: string }>();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error("[Tenant] Route error:", error);
    } else if (error.digest) {
      console.error("[Tenant] Route error digest:", error.digest);
    }
  }, [error]);

  return (
    <div className="p-6 flex flex-col gap-4 max-w-md">
      <h2 className="text-lg font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground">
        An unexpected error occurred in this workspace. Try again or return to
        the dashboard.
      </p>
      <div className="flex gap-3">
        <Button onClick={reset} variant="default" size="sm">
          Try again
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href={`/${params.tenantSlug}`}>Back to Dashboard</Link>
        </Button>
      </div>
    </div>
  );
}
