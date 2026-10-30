import { Suspense } from "react";
import { connection } from "next/server";

import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  FinancePageFallback,
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/finance/components/finance-page-states";
import { deriveFinanceAccess } from "@/features/finance/finance-access";
import { getPaymentSubaccount } from "@/features/finance/finance-queries";
import { listPaymentSubaccountBanks } from "@/features/finance/payment-subaccount-actions";
import { PaymentSubaccountForm } from "@/features/finance/components/payment-subaccount-form";

async function PaymentSettingsPageContent({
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
  const { canManageSubaccount } = deriveFinanceAccess(permissionCodes);

  if (!canManageSubaccount) {
    return <TenantAccessUnavailable />;
  }

  if (!financeModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  // Code review fix: getPaymentSubaccount threw on any Supabase error while
  // its Promise.all sibling (listPaymentSubaccountBanks) was deliberately
  // built to degrade to [] - a transient blip on this specific fetch would
  // take the whole page down instead. Degrade the same way, matching
  // finance/page.tsx's own established .catch(() => null) precedent for its
  // dashboard summary fetch.
  const [existing, banks] = await Promise.all([
    getPaymentSubaccount(tenantId).catch((error) => {
      console.error(
        `[payment-settings] getPaymentSubaccount failed for tenant ${tenantId}:`,
        error,
      );
      return null;
    }),
    listPaymentSubaccountBanks(tenantId),
  ]);

  return (
    <section className="mx-auto w-full max-w-2xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Finance
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Payment settings
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Set up your school&apos;s bank account so online payments can settle
          directly to you.
        </p>
      </div>

      <PaymentSubaccountForm
        banks={banks}
        existing={existing}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function PaymentSettingsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<FinancePageFallback />}>
      <PaymentSettingsPageContent params={params} />
    </Suspense>
  );
}
