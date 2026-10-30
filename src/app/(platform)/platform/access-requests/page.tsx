import { Suspense } from "react";
import { connection } from "next/server";

import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { PlatformAccessRequestTable } from "@/features/access-requests/platform-access-request-table";
import { parseAccessRequestListParams } from "@/features/access-requests/platform-filters";
import { listPlatformAccessRequests } from "@/features/access-requests/platform-queries";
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

function QueueFallback() {
  return <PlatformContentLoading />;
}

export async function requirePlatformActor() {
  const actor = await requireResolvedProfile("/platform/access-requests");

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

async function PlatformAccessRequestsQueue({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await connection();

  const actor = await requirePlatformActor();
  if (!actor) {
    return <AccessDenied />;
  }

  const params = parseAccessRequestListParams(await searchParams);
  const list = await listPlatformAccessRequests(params);

  return (
    <section className="mx-auto w-full max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Platform
          </p>
          <h1
            id="access-requests-heading"
            className="text-3xl font-semibold tracking-normal"
          >
            Access request review queue
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Review submitted school access requests. Approve provisioning or
            reject requests that do not meet platform requirements.
          </p>
        </div>
        <div className="rounded-lg border bg-muted px-3 py-2 text-sm text-muted-foreground">
          Signed in as{" "}
          <span className="font-medium text-foreground">
            {actor.profile.email ?? actor.profile.displayName ?? "Platform"}
          </span>
        </div>
      </div>

      <PlatformAccessRequestTable list={list} params={params} />
    </section>
  );
}

export default function PlatformAccessRequestsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<QueueFallback />}>
      <PlatformAccessRequestsQueue searchParams={searchParams} />
    </Suspense>
  );
}
