import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  fetchCurrentBroadcastCreditBalance,
  listAudienceFilterOptions,
} from "@/features/broadcasts/queries";
import { ComposeBroadcastWizard } from "@/features/broadcasts/components/compose-broadcast-wizard";

function ComposePageFallback() {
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

function ComposeUnavailableState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Broadcast composer is temporarily unavailable.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        We couldn&apos;t load the audience filters. Refresh the page to try
        again.
      </p>
    </section>
  );
}

async function ComposePageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  const canSend =
    context.data.membership.permissionCodes.includes("broadcast.send");
  const moduleActive =
    context.data.activeModuleSlugs.includes("email_broadcasting");

  if (!canSend) {
    return <TenantAccessUnavailable />;
  }

  if (!moduleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const [currentBalance, filterOptions] = await Promise.all([
    fetchCurrentBroadcastCreditBalance(tenantId).catch(() => null),
    listAudienceFilterOptions(tenantId).catch(() => null),
  ]);

  if (filterOptions === null) {
    return <ComposeUnavailableState />;
  }

  return (
    // Bug fix (live feedback), same gap as the main /broadcasts page - was
    // missing the app-wide page-level padding wrapper.
    <section className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/broadcasts`}
        >
          ← Back to broadcast credits
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Email Broadcasting
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Compose broadcast
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Select an audience, write your message, and review the estimated cost
          before sending.
        </p>
      </div>
      <ComposeBroadcastWizard
        currentBalance={currentBalance}
        filterOptions={filterOptions}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function ComposeBroadcastPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<ComposePageFallback />}>
      <ComposePageContent params={params} />
    </Suspense>
  );
}
