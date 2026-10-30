import { Suspense } from "react";
import { connection } from "next/server";

import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { FinanceWorkspace } from "@/features/finance/components/finance-workspace";
import {
  FinancePageFallback,
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/finance/components/finance-page-states";
import { deriveFinanceAccess } from "@/features/finance/finance-access";
import {
  getPaymentSubaccount,
  listFeeCategories,
  listFeeStructures,
  listFinanceAcademicOptions,
  listPaymentCategories,
} from "@/features/finance/finance-queries";

async function FinanceFeesPageContent({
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
  const { canReadFees, canManageFees, canReadBalances } =
    deriveFinanceAccess(permissionCodes);

  if (!canReadFees) {
    return <TenantAccessUnavailable />;
  }

  if (!financeModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const [
    feeCategories,
    paymentCategories,
    feeStructures,
    academicOptions,
    subaccount,
  ] = await Promise.all([
    listFeeCategories(tenantId),
    listPaymentCategories(tenantId),
    listFeeStructures(tenantId),
    listFinanceAcademicOptions(tenantId),
    getPaymentSubaccount(tenantId),
  ]);

  return (
    <FinanceWorkspace
      academicOptions={academicOptions}
      canManage={canManageFees}
      canReadBalances={canReadBalances}
      feeCategories={feeCategories}
      feeStructures={feeStructures}
      onlinePaymentActive={subaccount?.verificationStatus === "verified"}
      paymentCategories={paymentCategories}
      tenantId={tenantId}
      tenantSlug={tenantSlug}
    />
  );
}

export default function FinanceFeesPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<FinancePageFallback />}>
      <FinanceFeesPageContent params={params} />
    </Suspense>
  );
}
