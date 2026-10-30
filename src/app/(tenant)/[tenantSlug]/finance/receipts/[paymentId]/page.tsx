import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { getCurrentTenantBranding } from "@/features/branding/queries";
import {
  GOOGLE_FONTS_HREF,
  resolveFontStack,
} from "@/features/branding/font-stacks";
import { formatAmount } from "@/features/finance/format-amount";
import { getPaymentReceiptDetail } from "@/features/finance/finance-queries";
import { ReceiptPrintButton } from "@/features/finance/components/receipt-print-button";

function ReceiptPageFallback() {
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

function ReceiptNotFound() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Not found
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This receipt isn&apos;t available.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        The payment may not exist, may belong to a different school, or is a
        correction entry (which doesn&apos;t have its own receipt).
      </p>
    </section>
  );
}

// Prints only #receipt-print-area, regardless of the surrounding TenantShell
// app chrome (sidebar/header) this page is otherwise wrapped in - the
// standard "hide everything, then re-show one element" technique, which
// works without needing to know or modify TenantShell's own markup.
function ReceiptPrintStyles() {
  return (
    <style>{`
      @media print {
        body * { visibility: hidden; }
        #receipt-print-area, #receipt-print-area * { visibility: visible; }
        #receipt-print-area {
          position: absolute;
          top: 0;
          left: 0;
          width: 100%;
        }
      }
    `}</style>
  );
}

async function ReceiptPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string; paymentId: string }>;
}) {
  await connection();
  const { tenantSlug, paymentId } = await params;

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
  const canRead = permissionCodes.includes("finance.payments.read");

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!financeModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const [receipt, branding] = await Promise.all([
    getPaymentReceiptDetail(tenantId, tenantSlug, paymentId),
    getCurrentTenantBranding(tenantId),
  ]);

  if (!receipt) {
    return <ReceiptNotFound />;
  }

  // Light-touch branding, matching the public admissions portal's existing
  // pattern (fontFamily on the outer wrapper, primaryColor as a border
  // accent) rather than a heavier theming system - keeps the receipt
  // legible and print-safe regardless of which colors (if any) a tenant
  // has configured.
  const fontStack = resolveFontStack(branding.fontFamily);
  const primaryColor = branding.primaryColor ?? undefined;
  const accentColor = branding.accentColor ?? undefined;

  return (
    <>
      {fontStack ? <link href={GOOGLE_FONTS_HREF} rel="stylesheet" /> : null}
      <section
        className="mx-auto w-full max-w-2xl space-y-6 px-6 py-10 print:max-w-none print:px-0 print:py-0"
        style={fontStack ? { fontFamily: fontStack } : undefined}
      >
        <ReceiptPrintStyles />
        <div className="flex justify-end print:hidden">
          <ReceiptPrintButton />
        </div>
        <div
          className="space-y-6 rounded-lg border-2 p-8 print:border-none print:p-0"
          id="receipt-print-area"
          style={primaryColor ? { borderColor: primaryColor } : undefined}
        >
          <div
            className="flex items-center justify-between gap-4 border-b-2 pb-4"
            style={primaryColor ? { borderColor: primaryColor } : undefined}
          >
            <div className="flex items-center gap-3">
              {branding.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt=""
                  className="h-12 w-auto object-contain"
                  src={branding.logoUrl}
                />
              ) : null}
              <h1 className="text-2xl font-semibold tracking-normal">
                {context.data.tenant.displayName ?? context.data.tenant.slug}
              </h1>
            </div>
            <div className="text-right">
              <p
                className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground"
                style={accentColor ? { color: accentColor } : undefined}
              >
                Receipt
              </p>
              <p className="text-lg font-semibold">#{receipt.receiptNumber}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground">Payer</p>
              <p className="font-medium">
                {receipt.studentFirstName} {receipt.studentLastName}
              </p>
              {receipt.studentAdmissionNumber ? (
                <p className="text-muted-foreground">
                  {receipt.studentAdmissionNumber}
                </p>
              ) : null}
            </div>
            <div>
              <p className="text-muted-foreground">Date</p>
              <p className="font-medium">{receipt.paymentDate}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Method / category</p>
              <p className="font-medium">{receipt.paymentCategoryName}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Reference</p>
              <p className="font-medium">{receipt.reference ?? "—"}</p>
            </div>
          </div>

          <div className="border-t pt-4">
            <p className="text-muted-foreground">Amount paid</p>
            <p
              className="text-3xl font-semibold"
              style={accentColor ? { color: accentColor } : undefined}
            >
              {formatAmount(receipt.amount)}
            </p>
          </div>

          {receipt.note ? (
            <div className="border-t pt-4 text-sm">
              <p className="text-muted-foreground">Note</p>
              <p>{receipt.note}</p>
            </div>
          ) : null}

          <div className="border-t pt-4 text-xs text-muted-foreground">
            Manual payment — reconciliation reference: {tenantId}/{receipt.id}
          </div>
        </div>
      </section>
    </>
  );
}

export default function ReceiptPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; paymentId: string }>;
}) {
  return (
    <Suspense fallback={<ReceiptPageFallback />}>
      <ReceiptPageContent params={params} />
    </Suspense>
  );
}
