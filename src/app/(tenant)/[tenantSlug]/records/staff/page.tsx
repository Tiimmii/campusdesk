import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { Button } from "@/components/ui/button";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { StaffRecordsSection } from "@/features/records/components/staff-records-section";
import { parseStaffListParams } from "@/features/records/staff-filters";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function StaffRecordsFallback() {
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

function firstValue(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function StaffRecordsPageContent({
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

  const permissionCodes = context.data.membership.permissionCodes;
  const recordsModuleActive =
    context.data.activeModuleSlugs.includes("records");

  const canReadStaffRecords =
    recordsModuleActive &&
    permissionCodes.some((code) =>
      ["records.staff.read", "records.staff.manage"].includes(code),
    );
  const canManageStaffRecords =
    recordsModuleActive && permissionCodes.includes("records.staff.manage");
  const canReadMembership = permissionCodes.some((code) =>
    ["membership.read", "membership.manage"].includes(code),
  );
  const canManageMembership = permissionCodes.includes("membership.manage");
  const canManageAccounts = permissionCodes.includes("identity.account.manage");

  if (!canReadStaffRecords && !canReadMembership) {
    return <TenantAccessUnavailable />;
  }

  const resolvedSearchParams = await searchParams;
  const listParams = parseStaffListParams(resolvedSearchParams);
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
            Staff records, roles, and scopes
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Manage staff employment records and assign role templates and scopes
            to existing staff memberships.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/${tenantSlug}`}>Back to settings</Link>
        </Button>
      </div>

      <StaffRecordsSection
        canManageAccounts={canManageAccounts}
        canManageMembership={canManageMembership}
        canManageStaff={canManageStaffRecords}
        currentMembershipId={context.data.membership.id}
        editId={editId}
        params={listParams}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function StaffRecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<StaffRecordsFallback />}>
      <StaffRecordsPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
