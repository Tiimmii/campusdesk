import { Suspense } from "react";
import { connection } from "next/server";

import { requireResolvedProfile } from "@/lib/auth/guards";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { DashboardCard } from "@/components/dashboard/dashboard-card";
import { DashboardCardGrid } from "@/components/dashboard/dashboard-card-grid";
import { getPlatformDashboardSummary } from "@/features/tenants/platform-queries";
import PlatformContentLoading from "./loading";

// Story 9.4 (AC1): the first real content this route has ever shown -
// previously a static "coming later" placeholder. "Support" and "platform
// health" summaries are deliberately absent - see the header comment on
// getPlatformDashboardSummary (platform-queries.ts) for why.
async function PlatformDashboard() {
  await connection();

  const actor = await requireResolvedProfile("/platform");

  if (actor.status !== "resolved") {
    return (
      <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Access pending
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Profile access is not ready.
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Your account is authenticated, but a platform profile has not been
          activated. Contact support if you expected access.
        </p>
      </section>
    );
  }

  const isPlatformActor = actor.memberships.some(
    isPlatformMembership,
  );

  if (!isPlatformActor) {
    return (
      <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
          Access unavailable
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Platform access is not ready.
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Your account is authenticated, but this workspace is not available for
          your profile.
        </p>
      </section>
    );
  }

  const summary = await getPlatformDashboardSummary();
  const moduleAdoptionSummary =
    summary.moduleAdoption.length > 0
      ? summary.moduleAdoption
          .slice(0, 3)
          .map((module) => `${module.displayName}: ${module.tenantCount}`)
          .join(" · ")
      : "No modules active yet";
  const subscriptionSummary =
    Object.entries(summary.subscriptionCounts)
      .map(([status, count]) => `${status}: ${count}`)
      .join(" · ") || "No schools yet";

  return (
    <section className="mx-auto w-full max-w-6xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Platform
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Dashboard</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          A platform-wide summary of schools, requests, modules, and recent
          activity.
        </p>
      </div>

      <DashboardCardGrid>
        <DashboardCard
          title="Schools"
          value={summary.tenantCounts.total}
          scope={`${summary.tenantCounts.active} active · ${summary.tenantCounts.suspended} suspended`}
          action={{ label: "View all schools", href: "/platform/tenants" }}
        />
        <DashboardCard
          title="Pending access requests"
          value={summary.pendingAccessRequestCount}
          action={{
            label: "Review requests",
            href: "/platform/access-requests",
          }}
        />
        <DashboardCard
          title="Module adoption"
          value={summary.moduleAdoption.length}
          scope={moduleAdoptionSummary}
        />
        <DashboardCard
          title="Subscriptions"
          value={summary.subscriptionCounts.active ?? 0}
          scope={subscriptionSummary}
        />
        <DashboardCard
          title="Recent platform audit activity"
          value={summary.recentAuditTotalCount}
          action={{ label: "View audit log", href: "/platform/audits" }}
        />
      </DashboardCardGrid>
    </section>
  );
}

export default function PlatformPage() {
  return (
    <Suspense fallback={<PlatformContentLoading />}>
      <PlatformDashboard />
    </Suspense>
  );
}
