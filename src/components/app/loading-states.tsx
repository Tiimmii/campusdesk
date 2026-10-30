import type { ReactNode } from "react";

import { AdminTableLoadingRows } from "@/components/admin/admin-table";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

function LoadingShell({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-6xl flex-col justify-center gap-6 px-6 py-16">
      <div className="flex items-center gap-2 text-sm font-medium uppercase tracking-normal text-muted-foreground">
        <Spinner className="size-3" label={label} />
        <span role="status">{label}</span>
      </div>
      {children}
    </section>
  );
}

// Neutral fallback for a page-level Suspense boundary once the shared
// top-of-page progress bar (NextTopLoader, root layout) is already the
// primary "something is loading" signal for navigation - this exists only
// to avoid a blank content flash between the shell rendering and the real
// content arriving, not to explain what's happening (no label, no spinner,
// no "Verifying access" text). Roughly mirrors the header shape most tenant
// pages use so the swap-in doesn't jump.
function PageContentSkeleton() {
  return (
    <section
      aria-hidden="true"
      className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-72" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        <Skeleton className="h-10 w-32" />
      </div>
      <Skeleton className="h-72 w-full" />
    </section>
  );
}

function AccessCheckLoadingState({
  eyebrow = "Access check",
}: {
  eyebrow?: string;
}) {
  return (
    <LoadingShell label="Verifying access">
      <div className="max-w-xl space-y-4">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          {eyebrow}
        </p>
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-3/4 max-w-md" />
      </div>
    </LoadingShell>
  );
}

function PlatformDashboardLoadingState() {
  return (
    <LoadingShell label="Preparing Platform workspace">
      <div className="max-w-xl space-y-4">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Platform
        </p>
        <Skeleton className="h-10 w-full max-w-md" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
    </LoadingShell>
  );
}

function AccessRequestListLoadingState() {
  return (
    <LoadingShell label="Preparing access request queue">
      <div className="space-y-6">
        <div className="space-y-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-9 w-full max-w-sm" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        <div className="space-y-3 rounded-lg border bg-card p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Skeleton className="h-10 w-full max-w-md" />
            <Skeleton className="h-10 w-40" />
          </div>
          <AdminTableLoadingRows columns={9} rows={5} />
        </div>
      </div>
    </LoadingShell>
  );
}

function DetailPageLoadingState({
  eyebrow,
  label,
}: {
  eyebrow: string;
  label: string;
}) {
  return (
    <LoadingShell label={label}>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 border-b pb-6 md:flex-row md:items-start md:justify-between">
          <div className="space-y-3">
            <Skeleton className="h-5 w-32" />
            <p className="text-sm font-medium uppercase tracking-normal text-primary">
              {eyebrow}
            </p>
            <Skeleton className="h-10 w-full max-w-lg" />
            <Skeleton className="h-4 w-full max-w-2xl" />
          </div>
          <Skeleton className="h-10 w-44" />
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              className="space-y-3 rounded-lg border bg-card p-4"
              key={index}
            >
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-5 w-4/5" />
            </div>
          ))}
        </div>
      </div>
    </LoadingShell>
  );
}

function AccessRequestDetailLoadingState() {
  return (
    <DetailPageLoadingState
      eyebrow="Access request detail"
      label="Preparing access request detail"
    />
  );
}

function TenantDetailLoadingState() {
  return (
    <DetailPageLoadingState
      eyebrow="Platform school detail"
      label="Preparing school detail"
    />
  );
}

export {
  AccessCheckLoadingState,
  AccessRequestDetailLoadingState,
  AccessRequestListLoadingState,
  PlatformDashboardLoadingState,
  PageContentSkeleton,
  TenantDetailLoadingState,
};
