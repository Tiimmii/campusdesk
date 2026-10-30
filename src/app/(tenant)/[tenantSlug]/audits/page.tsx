import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { AuditLogTable } from "@/features/audit/components/audit-log-table";
import { parseAuditLogListParams } from "@/features/audit/filters";
import {
  loadAuditLogFilterOptions,
  loadAuditLogList,
} from "@/features/audit/queries";

function AuditFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary
  // loading signal now - this neutral skeleton only exists to avoid a
  // blank content flash between the shell rendering and real content
  // arriving, not to explain what's happening (no "Verifying access"
  // text - see the s7-support hardening doc's access-check theme).
  return <PageContentSkeleton />;
}

function TenantAccessUnavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Workspace access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile.
      </p>
    </section>
  );
}

function TenantSuspendedState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates this
        workspace.
      </p>
    </section>
  );
}

async function AuditPageContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (context.data.tenant.status === "suspended") {
    return <TenantSuspendedState />;
  }

  // Story 9.1, AC2 - only tenant-permitted audit records are visible.
  // audit.read is already seeded (supabase/seeds/001_platform_catalog.sql)
  // and granted to school_administrator/platform_super_admin (locked) and
  // ict_administrator (unlocked) - never consumed anywhere until this page.
  const canRead =
    context.data.membership.permissionCodes.includes("audit.read");

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  const resolvedSearchParams = await searchParams;
  const listParams = parseAuditLogListParams(resolvedSearchParams);
  const scope = { kind: "tenant" as const, tenantId: context.data.tenant.id };

  const [list, filterOptions] = await Promise.all([
    loadAuditLogList(scope, listParams),
    loadAuditLogFilterOptions(scope),
  ]);

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p
          className="text-sm font-semibold uppercase tracking-normal text-primary"
          id="audit-log-heading"
        >
          Audit
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Audit log</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Inspect actions taken across your school workspace - filter by actor,
          action, module, entity, date range, and outcome.
        </p>
      </div>

      <AuditLogTable
        basePath={`/${tenantSlug}/audits`}
        filterOptions={filterOptions}
        initialList={list}
        initialParams={listParams}
        scope={scope}
      />
    </section>
  );
}

export default function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<AuditFallback />}>
      <AuditPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
