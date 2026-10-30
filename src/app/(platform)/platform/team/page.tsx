import { Suspense } from "react";
import { connection } from "next/server";

import { requirePlatformActor } from "@/app/(platform)/platform/access-requests/page";
import { PlatformTeamTable } from "@/features/platform-team/components/platform-team-table";
import { InvitePlatformTeamMemberForm } from "@/features/platform-team/components/invite-platform-team-member-form";
import { listPlatformTeamMembers } from "@/features/platform-team/platform-team-queries";
import PlatformContentLoading from "../loading";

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

async function PlatformTeamContent() {
  await connection();

  const actor = await requirePlatformActor();
  if (!actor) {
    return <AccessDenied />;
  }

  const rows = await listPlatformTeamMembers();

  return (
    <section className="mx-auto w-full max-w-5xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Platform
        </p>
        <h1
          id="platform-team-heading"
          className="text-3xl font-semibold tracking-normal"
        >
          Team
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Manage who has Platform platform access. Invited team members receive an
          Platform Super Admin login.
        </p>
      </div>

      <PlatformTeamTable rows={rows} />

      <InvitePlatformTeamMemberForm />
    </section>
  );
}

export default function PlatformTeamPage() {
  return (
    <Suspense fallback={<PlatformContentLoading />}>
      <PlatformTeamContent />
    </Suspense>
  );
}
