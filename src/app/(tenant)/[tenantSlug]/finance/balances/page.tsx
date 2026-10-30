import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { BalancesWorkspace } from "@/features/finance/components/balances-workspace";
import { parseBalanceListParams } from "@/features/finance/balance-filters";
import {
  listFinanceAcademicOptions,
  listPaymentCategories,
  listStudentFeeBalances,
} from "@/features/finance/finance-queries";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function BalancesPageFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary loading
  // signal - this neutral skeleton only exists to avoid a blank content flash
  // between the shell rendering and real content arriving.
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
        Finance is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask Platform or a School Administrator to activate the Finance module.
      </p>
    </section>
  );
}

async function BalancesPageContent({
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
  const financeModuleActive =
    context.data.activeModuleSlugs.includes("finance");
  const canRead = permissionCodes.includes("finance.balances.read");
  const canRecordPayments = permissionCodes.includes("finance.payments.record");
  const canViewPayments = permissionCodes.includes("finance.payments.read");
  const canCorrectPayments = permissionCodes.includes(
    "finance.payments.correct",
  );

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!financeModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const resolvedSearchParams = await searchParams;
  const listParams = parseBalanceListParams(resolvedSearchParams);

  const [academicOptions, balances, paymentCategories] = await Promise.all([
    listFinanceAcademicOptions(tenantId),
    listStudentFeeBalances(tenantId, tenantSlug, listParams),
    canRecordPayments ? listPaymentCategories(tenantId) : Promise.resolve([]),
  ]);

  const academicLevelOptions = academicOptions.levels.map((level) => ({
    value: level.id,
    label: level.name,
  }));
  const departmentOptions = academicOptions.departments.map((department) => ({
    value: department.id,
    label: department.name,
  }));

  return (
    <BalancesWorkspace
      academicLevelOptions={academicLevelOptions}
      canCorrectPayments={canCorrectPayments}
      canRecordPayments={canRecordPayments}
      canViewPayments={canViewPayments}
      departmentOptions={departmentOptions}
      initialList={balances}
      initialParams={listParams}
      paymentCategories={paymentCategories}
      tenantId={tenantId}
      tenantSlug={tenantSlug}
    />
  );
}

export default function BalancesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<BalancesPageFallback />}>
      <BalancesPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
