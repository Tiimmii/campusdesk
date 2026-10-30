import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { Button } from "@/components/ui/button";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { GuardianRecordsSection } from "@/features/records/components/guardian-records-section";
import { parseGuardianListParams } from "@/features/records/guardian-filters";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function GuardianRecordsFallback() {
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
        school.
      </p>
    </section>
  );
}

function ModuleDisabledState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Module disabled
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Records is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask Platform or a School Administrator to activate the Records module.
      </p>
    </section>
  );
}

function firstValue(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function GuardianRecordsPageContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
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

  const canRead = context.data.membership.permissionCodes.some((code) =>
    ["records.guardian.read", "records.guardian.manage"].includes(code),
  );
  const canManage = context.data.membership.permissionCodes.includes(
    "records.guardian.manage",
  );
  const canManageAccounts = context.data.membership.permissionCodes.includes(
    "identity.account.manage",
  );

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!context.data.activeModuleSlugs.includes("records")) {
    return <ModuleDisabledState />;
  }

  const resolvedSearchParams = await searchParams;
  const listParams = parseGuardianListParams(resolvedSearchParams);
  const editId = firstValue(resolvedSearchParams.edit);
  const tenantId = context.data.tenant.id;

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <Link
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
            href={`/${tenantSlug}/records`}
          >
            ← Back to records
          </Link>
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Records
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Parent and guardian records
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Create parent and guardian records and link them to students within
            your assigned academic scope.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/${tenantSlug}`}>Back to settings</Link>
        </Button>
      </div>

      <GuardianRecordsSection
        canManage={canManage}
        canManageAccounts={canManageAccounts}
        editId={editId}
        params={listParams}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function GuardianRecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<GuardianRecordsFallback />}>
      <GuardianRecordsPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
