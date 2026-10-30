import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { AccountSettingsForm } from "@/features/account/components/account-settings-form";
import { getOwnProfileDetails } from "@/features/account/queries";

function AccountFallback() {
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

async function AccountPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  // Story 8.5 - no additional permission check beyond active tenant
  // membership: any authenticated user manages their own account, matching
  // the story's own "As any authenticated user" framing, not a role-gated
  // admin feature like /branding.
  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  const profile = await getOwnProfileDetails(context.data.actor.userId);

  if (!profile) {
    return <TenantAccessUnavailable />;
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Account
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Account settings
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Manage your profile picture, contact details, and appearance
          preference.
        </p>
      </div>

      <AccountSettingsForm
        authUserId={context.data.actor.userId}
        profile={profile}
        revalidateBasePath={`/${tenantSlug}`}
      />
    </section>
  );
}

export default function AccountPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<AccountFallback />}>
      <AccountPageContent params={params} />
    </Suspense>
  );
}
