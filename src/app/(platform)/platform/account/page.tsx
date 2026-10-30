import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { AccountSettingsForm } from "@/features/account/components/account-settings-form";
import { getOwnProfileDetails } from "@/features/account/queries";

function AccountFallback() {
  return <PageContentSkeleton />;
}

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

async function AccountPageContent() {
  await connection();

  // Matches the same defense-in-depth pattern already used by every other
  // Platform page (e.g. access-requests/page.tsx) - PlatformLayout already gates
  // on platform membership, this re-checks so the page never assumes it.
  const actor = await requireResolvedProfile("/platform/account");

  if (actor.status !== "resolved") {
    return <AccessDenied />;
  }

  const isPlatform = actor.memberships.some(isPlatformMembership);

  if (!isPlatform) {
    return <AccessDenied />;
  }

  const profile = await getOwnProfileDetails(actor.user.id);

  if (!profile) {
    return <AccessDenied />;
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
        authUserId={actor.user.id}
        profile={profile}
        revalidateBasePath="/platform"
        showPersonalBranding
      />
    </section>
  );
}

export default function AccountPage() {
  return (
    <Suspense fallback={<AccountFallback />}>
      <AccountPageContent />
    </Suspense>
  );
}
