import { Suspense } from "react";
import { connection } from "next/server";

import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { AuditLogTable } from "@/features/audit/components/audit-log-table";
import { parseAuditLogListParams } from "@/features/audit/filters";
import {
  loadAuditLogFilterOptions,
  loadAuditLogList,
} from "@/features/audit/queries";
import PlatformContentLoading from "../loading";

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

// Story 9.1, Resolved Decision 3 - a small, deliberate departure from every
// other Platform page's coarse "is an Platform platform-role member" gate:
// audit.platform_read is a `critical`-sensitivity permission, already
// seeded and locked to platform_super_admin only
// (supabase/seeds/001_platform_catalog.sql), and AC3 itself frames access
// as "according to Platform authority" - checking the permission code
// explicitly (not just role membership) is more correct and costs nothing
// today since it's locked to the same role anyway, but keeps this page
// honest if that ever changes independently of role membership. Named
// locally rather than imported, matching this codebase's own established
// per-page-actor-check-function convention (see
// requirePlatformActorForTenantDetail,
// requirePlatformActorForAccessRequestProvisioning).
async function requirePlatformAuditActor() {
  const actor = await requireResolvedProfile("/platform/audits");
  if (actor.status !== "resolved") return null;

  const platformMembership = actor.memberships.find(isPlatformMembership);
  if (!platformMembership) return null;

  if (!platformMembership.permissionCodes.includes("audit.platform_read")) {
    return null;
  }

  return actor;
}

async function PlatformAuditContent({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await connection();

  const actor = await requirePlatformAuditActor();
  if (!actor) {
    return <AccessDenied />;
  }

  const listParams = parseAuditLogListParams(await searchParams);
  const scope = { kind: "platform" as const };

  const [list, filterOptions] = await Promise.all([
    loadAuditLogList(scope, listParams),
    loadAuditLogFilterOptions(scope),
  ]);

  return (
    <section className="mx-auto w-full max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-2">
        <p
          className="text-sm font-semibold uppercase tracking-normal text-primary"
          id="audit-log-heading"
        >
          Platform
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">Audit log</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Inspect platform-level school, module, subscription, support, and
          authentication events across every school - filter by actor, action,
          module, entity, school, date range, and outcome.
        </p>
      </div>

      <AuditLogTable
        basePath="/platform/audits"
        filterOptions={filterOptions}
        initialList={list}
        initialParams={listParams}
        scope={scope}
      />
    </section>
  );
}

function AuditFallback() {
  return <PlatformContentLoading />;
}

export default function PlatformAuditPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<AuditFallback />}>
      <PlatformAuditContent searchParams={searchParams} />
    </Suspense>
  );
}
