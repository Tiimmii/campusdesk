import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { AccessRequestDetailLoadingState } from "@/components/app/loading-states";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { PlatformAccessRequestDetail } from "@/features/access-requests/platform-access-request-detail";
import { getPlatformAccessRequestById } from "@/features/access-requests/platform-queries";

type Params = Promise<{ requestId: string }>;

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
        Your account is authenticated, but this access request is not available
        for your profile.
      </p>
    </section>
  );
}

function DetailFallback() {
  return <AccessRequestDetailLoadingState />;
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

async function PlatformAccessRequestDetailPage({ params }: { params: Params }) {
  await connection();

  const actor = await requirePlatformActor();
  if (!actor) {
    return <AccessDenied />;
  }

  const { requestId } = await params;
  const request = await getPlatformAccessRequestById(requestId);

  if (!request) {
    notFound();
  }

  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PlatformAccessRequestDetail request={request} />
    </section>
  );
}

export default function AccessRequestDetailRoute({
  params,
}: {
  params: Params;
}) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <PlatformAccessRequestDetailPage params={params} />
    </Suspense>
  );
}
