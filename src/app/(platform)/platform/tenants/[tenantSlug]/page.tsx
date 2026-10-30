import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { TenantDetailLoadingState } from "@/components/app/loading-states";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { PlatformTenantDetail } from "@/features/tenants/platform-tenant-detail";
import {
  getPlatformTenantAnalyticsSummary,
  getPlatformTenantDetailBySlug,
} from "@/features/tenants/platform-queries";
import { fetchPlatformRecordGrowthSeries } from "@/features/analytics/platform-growth-query";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getCurrentTenantBranding } from "@/features/branding/queries";

type Params = Promise<{ tenantSlug: string }>;

function AccessDenied() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Platform access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this school governance surface is not
        available for your profile.
      </p>
    </section>
  );
}

function DetailFallback() {
  return <TenantDetailLoadingState />;
}

export async function requirePlatformActorForTenantDetail() {
  const actor = await requireResolvedProfile("/platform/tenants");

  if (actor.status !== "resolved") {
    return null;
  }

  const isPlatformActor = actor.memberships.some(
    ({ roleTemplateSlug, tenantType, tenantStatus, tenantDeletedAt }) =>
      isPlatformMembership({
        roleTemplateSlug,
        tenantType,
        tenantStatus,
        tenantDeletedAt,
      }),
  );

  return isPlatformActor ? actor : null;
}

async function PlatformTenantDetailPage({ params }: { params: Params }) {
  await connection();

  const actor = await requirePlatformActorForTenantDetail();
  if (!actor) {
    return <AccessDenied />;
  }

  const { tenantSlug } = await params;
  const tenant = await getPlatformTenantDetailBySlug(tenantSlug);

  if (!tenant) {
    notFound();
  }

  const today = new Date();
  const ninetyDaysAgo = new Date(today);
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
  const supabase = await createServerSupabaseClient();

  const [analyticsSummary, growthPoints, branding] = await Promise.all([
    getPlatformTenantAnalyticsSummary(tenant.id),
    fetchPlatformRecordGrowthSeries(supabase, {
      tenantId: tenant.id,
      recordType: null,
      dateFrom: ninetyDaysAgo.toISOString().slice(0, 10),
      dateTo: today.toISOString().slice(0, 10),
      bucket: "month",
    }),
    // User-reported: this school's own analytics (reusing
    // TenantAnalyticsView verbatim) didn't match its own tenant branding -
    // Platform's platform-wide charts elsewhere stay unbranded by design, but
    // this section is explicitly this one school's own data.
    getCurrentTenantBranding(tenant.id),
  ]);

  return (
    <section className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PlatformTenantDetail
        analyticsSummary={analyticsSummary}
        branding={branding}
        growthPoints={growthPoints}
        tenant={tenant}
      />
    </section>
  );
}

export default function TenantDetailRoute({ params }: { params: Params }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <PlatformTenantDetailPage params={params} />
    </Suspense>
  );
}
