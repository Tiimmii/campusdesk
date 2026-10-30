import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { BroadcastCreditsView } from "@/features/broadcast-credits/components/broadcast-credits-view";
import { BroadcastCreditPurchaseStatusBanner } from "@/features/broadcast-credits/components/broadcast-credit-purchase-status-banner";
import { PurchaseCreditsDialog } from "@/features/broadcast-credits/components/purchase-credits-dialog";
import { fetchBroadcastCreditLedger } from "@/features/broadcast-credits/queries";
import { parseBroadcastCreditLedgerParams } from "@/features/broadcast-credits/filters";
import { getBroadcastCreditPricing } from "@/features/tenants/broadcast-credit-pricing-queries";
import { BroadcastHistoryView } from "@/features/broadcasts/components/broadcast-history-view";
import { fetchBroadcastHistory } from "@/features/broadcasts/history-query";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function BroadcastsPageFallback() {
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
        Email Broadcasting is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask Platform to activate the Email Broadcasting module.
      </p>
    </section>
  );
}

// Code-review fix: every other failure mode on this page (access, suspended,
// module-disabled) already degrades to a graceful state - the data fetch
// below did not, and would have surfaced as a raw unhandled exception.
function LedgerUnavailableState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Broadcast credits couldn&apos;t be loaded.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Try refreshing the page. If this keeps happening, contact support.
      </p>
    </section>
  );
}

async function BroadcastsPageContent({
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

  const canView = context.data.membership.permissionCodes.includes(
    "broadcast_credits.view",
  );
  const moduleActive =
    context.data.activeModuleSlugs.includes("email_broadcasting");

  if (!canView) {
    return <TenantAccessUnavailable />;
  }

  if (!moduleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const resolvedSearchParams = await searchParams;
  const listParams = parseBroadcastCreditLedgerParams(resolvedSearchParams);

  const supabase = await createServerSupabaseClient();
  let initialResult;
  let initialHistoryResult;
  try {
    [initialResult, initialHistoryResult] = await Promise.all([
      fetchBroadcastCreditLedger(supabase, tenantId, listParams),
      fetchBroadcastHistory(supabase, tenantId, { page: 1, pageSize: 10 }),
    ]);
  } catch {
    return <LedgerUnavailableState />;
  }

  // Story 10.5 AC2: a manually-blocked broadcast and an automatically-
  // blocked prospect confirmation are the exact same underlying problem
  // (the school is out of credits) - one shared alert, not a
  // prospect-specific query, matching this story's own Dev Notes decision.
  // Code review fix: deliberately isolated from the critical fetch above
  // (its own try/catch, not folded into that Promise.all) and its own
  // `.error` is explicitly checked - a failure in this purely cosmetic
  // addition must never take down the pre-existing ledger + history view,
  // and must never silently suppress a genuine alert by treating an error
  // response the same as "no blocked attempts".
  let hasRecentBlockedAttempt = false;
  try {
    const thirtyDaysAgo = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000,
    ).toISOString();

    const { count, error } = await supabase
      .from("broadcast_credit_ledger")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("entry_type", "blocked_attempt")
      .gte("created_at", thirtyDaysAgo);

    if (error) {
      console.error(
        `[broadcasts] blocked-attempt alert query failed for tenant ${tenantId}:`,
        error,
      );
    } else {
      hasRecentBlockedAttempt = (count ?? 0) > 0;
    }
  } catch (error) {
    console.error(
      `[broadcasts] blocked-attempt alert query threw for tenant ${tenantId}:`,
      error,
    );
  }

  const canSend =
    context.data.membership.permissionCodes.includes("broadcast.send");
  const canPurchase = context.data.membership.permissionCodes.includes(
    "broadcast_credits.purchase",
  );

  // Best-effort: a pricing-fetch failure must not take down the whole page
  // (the ledger/history above already loaded successfully) - the purchase
  // dialog itself degrades to hidden when the price is null, matching AC3's
  // "not yet configured" being a real, expected state.
  let pricePerCreditNaira: number | null = null;
  if (canPurchase) {
    try {
      pricePerCreditNaira = await getBroadcastCreditPricing({
        tenantId,
        tenantSlug,
      });
    } catch (error) {
      console.error(
        `[broadcasts] getBroadcastCreditPricing failed for tenant ${tenantId}:`,
        error,
      );
    }
  }

  return (
    // Bug fix (live feedback): this page was missing the app-wide page-level
    // padding wrapper every other module page uses (mx-auto w-full max-w-*
    // space-y-* px-6 py-10 lg:px-8, e.g. finance/page.tsx,
    // examinations/page.tsx) - without it, content ran flush against the
    // sidebar with no breathing room.
    <section className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Email Broadcasting
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Broadcast credits
          </h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Credits can be purchased online or granted by Platform. This is your
            current balance and the full history of grants, purchases, spends,
            and blocked attempts.
          </p>
        </div>
        <div className="flex flex-col items-end gap-3">
          {canSend ? (
            <Button asChild>
              <Link href={`/${tenantSlug}/broadcasts/compose`}>
                Compose broadcast
              </Link>
            </Button>
          ) : null}
          {canPurchase ? (
            <PurchaseCreditsDialog
              pricePerCreditNaira={pricePerCreditNaira}
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          ) : null}
        </div>
      </div>
      <BroadcastCreditPurchaseStatusBanner />
      {hasRecentBlockedAttempt ? (
        <FeedbackMessage tone="error">
          Some emails were blocked in the last 30 days because this school ran
          out of broadcast credits. This includes both manually sent broadcasts
          and automatic Prospect application confirmations. Ask Platform for more
          credits to resume sending.
        </FeedbackMessage>
      ) : null}
      <BroadcastCreditsView
        initialParams={listParams}
        initialResult={initialResult}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />

      <div className="space-y-2">
        <h2 className="text-xl font-semibold tracking-normal">
          Broadcast history
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Who sent each broadcast, to which audience, when, and how many credits
          it cost.
        </p>
      </div>
      <BroadcastHistoryView
        initialResult={initialHistoryResult}
        tenantId={tenantId}
      />
    </section>
  );
}

export default function BroadcastsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<BroadcastsPageFallback />}>
      <BroadcastsPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
