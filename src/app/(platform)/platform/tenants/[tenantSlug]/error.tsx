"use client";

import { Button } from "@/components/ui/button";

export default function TenantDetailError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <section className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          School detail unavailable
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          School data could not be loaded.
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          The page did not change any module state. Retry the school detail
          load, or review platform audit availability before making changes.
        </p>
        <Button className="w-fit" onClick={reset} type="button">
          Retry
        </Button>
      </section>
    </main>
  );
}
