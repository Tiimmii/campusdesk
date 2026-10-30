import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { LoginHistoryList } from "@/features/audit/components/login-history-list";
import { getOwnLoginHistory } from "@/features/account/queries";
import { getTenantLoginHistory } from "@/features/audit/login-history-query";

function LoginHistoryFallback() {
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

async function LoginHistoryPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  // Story 8.5's own precedent (account page): any authenticated tenant
  // member manages/views their own account-adjacent data - no additional
  // permission check beyond active membership for the self-service section
  // below. The tenant-wide section is the one that's gated (audit.read).
  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  const canReadTenantHistory =
    context.data.membership.permissionCodes.includes("audit.read");

  const [ownHistory, tenantHistory] = await Promise.all([
    getOwnLoginHistory(context.data.actor.userId),
    canReadTenantHistory
      ? getTenantLoginHistory(context.data.tenant.id)
      : Promise.resolve([]),
  ]);

  return (
    <section className="mx-auto w-full max-w-3xl space-y-10 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Account
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Login history
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Your most recent sign-in activity on this account.
        </p>
      </div>

      <LoginHistoryList entries={ownHistory} />

      {canReadTenantHistory ? (
        <div className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold">Team login activity</h2>
            <p className="text-sm text-muted-foreground">
              Recent sign-in activity across everyone with an active account at
              this school.
            </p>
          </div>
          <LoginHistoryList
            emptyMessage="No team sign-in activity recorded yet."
            entries={tenantHistory.map((entry) => ({
              id: entry.id,
              action: entry.action,
              outcome: entry.outcome,
              occurredAt: entry.occurredAt,
              actorLabel:
                entry.actorDisplayName ?? entry.actorEmail ?? "Unknown user",
            }))}
          />
        </div>
      ) : null}
    </section>
  );
}

export default function LoginHistoryPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<LoginHistoryFallback />}>
      <LoginHistoryPageContent params={params} />
    </Suspense>
  );
}
