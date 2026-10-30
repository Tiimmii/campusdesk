import { Suspense } from "react";
import { connection } from "next/server";

import { requireResolvedProfile } from "@/lib/auth/guards";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getPlatformDashboardSummary } from "@/features/tenants/platform-queries";
import {
  fetchPlatformRecordGrowthSeries,
  type RecordGrowthFilters,
} from "@/features/analytics/platform-growth-query";
import { fetchDistinctAuditTenants } from "@/features/audit/audit-log-query";
import { PlatformGrowthChart } from "@/features/analytics/components/platform-growth-chart";
import { PlatformModuleAdoptionChart } from "@/features/analytics/components/platform-module-adoption-chart";
import { PlatformTenantStatusChart } from "@/features/analytics/components/platform-tenant-status-chart";
import PlatformContentLoading from "../loading";

// Story 9.6 - gating mirrors /platform/page.tsx exactly (requireResolvedProfile,
// the same isPlatformMembership check, the same two denial states).
function defaultInitialFilters(): RecordGrowthFilters {
  const today = new Date();
  const from = new Date(today);
  from.setDate(from.getDate() - 90);
  return {
    tenantId: null,
    recordType: null,
    dateFrom: from.toISOString().slice(0, 10),
    dateTo: today.toISOString().slice(0, 10),
    bucket: "month",
  };
}

async function PlatformAnalytics() {
  await connection();

  const actor = await requireResolvedProfile("/platform/analytics");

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

  const supabase = await createServerSupabaseClient();
  const filters = defaultInitialFilters();

  const [dashboardSummary, growthPoints, tenantOptions] = await Promise.all([
    getPlatformDashboardSummary(),
    fetchPlatformRecordGrowthSeries(supabase, filters),
    fetchDistinctAuditTenants(supabase),
  ]);

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Platform analytics
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Analytics</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Record growth, module adoption, and platform composition across every
          school.
        </p>
      </div>

      <PlatformGrowthChart
        initialPoints={growthPoints}
        tenantOptions={tenantOptions}
      />

      <PlatformModuleAdoptionChart
        moduleAdoption={dashboardSummary.moduleAdoption}
      />

      <PlatformTenantStatusChart
        subscriptionCounts={dashboardSummary.subscriptionCounts}
        tenantCounts={dashboardSummary.tenantCounts}
      />
    </section>
  );
}

export default function PlatformAnalyticsPage() {
  return (
    <Suspense fallback={<PlatformContentLoading />}>
      <PlatformAnalytics />
    </Suspense>
  );
}
