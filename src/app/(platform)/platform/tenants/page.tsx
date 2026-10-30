import { Suspense } from "react";
import { connection } from "next/server";

import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { PlatformTenantTable } from "@/features/tenants/components/platform-tenant-table";
import { parsePlatformTenantListParams } from "@/features/tenants/platform-tenant-filters";
import { fetchPlatformTenantList } from "@/features/tenants/platform-tenant-list-query";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import PlatformContentLoading from "../loading";

// Story 9.4: this route was never built - only the [tenantSlug] detail page
// existed. The user's report ("Tenants page doesn't show all tenants") was
// this: clicking "Tenants" in the sidebar 404'd, not a filtered/limited
// query bug (see platform-tenant-list-query.ts's header comment for the full
// root-cause note).

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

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
        Your account is authenticated, but this Platform surface is not available
        for your profile.
      </p>
    </section>
  );
}

function TenantsFallback() {
  return <PlatformContentLoading />;
}

// Locally-named copy per this codebase's established convention (see
// requirePlatformActorForTenantDetail, requirePlatformActorForAccessRequestProvisioning
// and Story 9.1's requirePlatformAuditActor) - not a shared cross-page import.
async function requirePlatformActorForTenantList() {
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

async function PlatformTenantsList({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await connection();

  const actor = await requirePlatformActorForTenantList();
  if (!actor) {
    return <AccessDenied />;
  }

  const params = parsePlatformTenantListParams(await searchParams);
  const supabase = await createServerSupabaseClient();
  const list = await fetchPlatformTenantList(supabase, params);

  return (
    <section className="mx-auto w-full max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Platform
        </p>
        <h1
          id="platform-tenants-heading"
          className="text-3xl font-semibold tracking-normal"
        >
          Schools
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Every school on the platform. Open a school to see its full detail,
          modules, and recent activity.
        </p>
      </div>

      <PlatformTenantTable list={list} params={params} />
    </section>
  );
}

export default function PlatformTenantsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<TenantsFallback />}>
      <PlatformTenantsList searchParams={searchParams} />
    </Suspense>
  );
}
