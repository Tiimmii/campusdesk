import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { requireResolvedProfile } from "@/lib/auth/guards";
import { LoginHistoryList } from "@/features/audit/components/login-history-list";
import { getOwnLoginHistory } from "@/features/account/queries";

function LoginHistoryFallback() {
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

async function LoginHistoryPageContent() {
  await connection();

  const actor = await requireResolvedProfile("/platform/login-history");

  if (actor.status !== "resolved") {
    return <AccessDenied />;
  }

  const isPlatform = actor.memberships.some(isPlatformMembership);

  if (!isPlatform) {
    return <AccessDenied />;
  }

  const ownHistory = await getOwnLoginHistory(actor.user.id);

  return (
    <section className="mx-auto w-full max-w-3xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Account
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Login history
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Your most recent sign-in activity on this account.
        </p>
      </div>

      <LoginHistoryList entries={ownHistory} />
    </section>
  );
}

export default function LoginHistoryPage() {
  return (
    <Suspense fallback={<LoginHistoryFallback />}>
      <LoginHistoryPageContent />
    </Suspense>
  );
}
