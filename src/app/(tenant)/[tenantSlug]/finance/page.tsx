import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";

import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { getCurrentTenantBranding } from "@/features/branding/queries";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import { getFinanceDashboardSummary } from "@/features/finance/finance-queries";
import { FinanceDashboard } from "@/features/finance/components/finance-dashboard";
import { ExportLedgerDialog } from "@/features/finance/components/export-ledger-dialog";
import {
  FinancePageFallback,
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/finance/components/finance-page-states";
import { deriveFinanceAccess } from "@/features/finance/finance-access";

async function FinancePageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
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
  const { canReadFees, canReadBalances, canViewReports, canManageSubaccount } =
    deriveFinanceAccess(permissionCodes);

  // /finance is the shared entry point for every Finance-permitted role,
  // not just reports viewers - the bar to enter is "holds any Finance
  // permission at all"; each section below is then independently gated on
  // its own specific permission, matching the fine-grained-permission
  // convention used throughout this domain.
  if (
    !canReadFees &&
    !canReadBalances &&
    !canViewReports &&
    !canManageSubaccount
  ) {
    return <TenantAccessUnavailable />;
  }

  if (!financeModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  // The dashboard summary must never take the whole shared /finance hub
  // down for every Finance-permitted user (not just report viewers) if the
  // RPC has a transient failure - degrade to "couldn't load" instead of
  // throwing into Promise.all, matching the fee/balances nav cards' own
  // independence from this specific permission's data.
  const [summary, branding] = await Promise.all([
    canViewReports
      ? getFinanceDashboardSummary(tenantId, tenantSlug).catch((error) => {
          console.error(
            `[finance] dashboard summary failed for tenant ${tenantId}:`,
            error,
          );
          return null;
        })
      : Promise.resolve(null),
    getCurrentTenantBranding(tenantId),
  ]);

  const fontStack = resolveFontStack(branding.fontFamily);

  return (
    <>
      {fontStack ? <link href={GOOGLE_FONTS_HREF} rel="stylesheet" /> : null}
      <section
        className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8"
        style={fontStack ? { fontFamily: fontStack } : undefined}
      >
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Finance
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">Finance</h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Fee configuration, student balances, and — where permitted — an
            interactive dashboard of outstanding balances and payment activity.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {canReadFees ? (
            <Link
              className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={`/${tenantSlug}/finance/fees`}
            >
              <h2 className="font-semibold">Fee configuration</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Fee categories, payment categories, and fee structures.
              </p>
            </Link>
          ) : null}
          {canReadBalances ? (
            <Link
              className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={`/${tenantSlug}/finance/balances`}
            >
              <h2 className="font-semibold">Student balances</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Fees owed per student, payments, receipts, and corrections.
              </p>
            </Link>
          ) : null}
          {canManageSubaccount ? (
            <Link
              className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={`/${tenantSlug}/finance/payment-settings`}
            >
              <h2 className="font-semibold">Payment settings</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Set up your bank account to start collecting payments online.
              </p>
            </Link>
          ) : null}
        </div>

        {canViewReports ? (
          <div className="flex justify-end">
            <ExportLedgerDialog
              logoUrl={branding.logoUrl}
              primaryColor={branding.primaryColor}
              tenantDisplayName={context.data.tenant.displayName ?? tenantSlug}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </div>
        ) : null}

        {canViewReports ? (
          summary ? (
            <FinanceDashboard branding={branding} summary={summary} />
          ) : (
            <div className="rounded-lg border p-4 text-sm text-muted-foreground">
              Couldn&apos;t load the dashboard summary right now. Try refreshing
              the page.
            </div>
          )
        ) : null}
      </section>
    </>
  );
}

export default function FinancePage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<FinancePageFallback />}>
      <FinancePageContent params={params} />
    </Suspense>
  );
}
