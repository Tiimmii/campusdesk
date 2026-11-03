import { Suspense } from "react";
import type { ReactNode } from "react";
import { connection } from "next/server";

import { requireResolvedProfile } from "@/lib/auth/guards";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { getSwitchableTenants } from "@/lib/auth/switchable-tenants";
import { PlatformShell } from "@/components/app-shell/platform-shell";
import { GOOGLE_FONTS_HREF } from "@/features/branding/font-stacks";

function PlatformAccessDenied() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Platform access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile. Contact your administrator if you expected access.
      </p>
    </section>
  );
}

async function PlatformShellContent({ children }: { children: ReactNode }) {
  await connection();
  const actor = await requireResolvedProfile("/platform");

  if (actor.status !== "resolved") {
    return (
      <PlatformShell actorName={null} platformRoleSlug={null}>
        <PlatformAccessDenied />
      </PlatformShell>
    );
  }

  const platformMembership =
    actor.memberships.find(isPlatformMembership) ?? null;
  const isPlatform = platformMembership !== null;
  const switchableTenants = getSwitchableTenants(actor.memberships);
  const brandingFontLink = actor.profile?.platformFontFamily ? (
    <link href={GOOGLE_FONTS_HREF} rel="stylesheet" />
  ) : null;

  if (!isPlatform) {
    return (
      <>
        {brandingFontLink}
        <PlatformShell
          actorAvatarUrl={actor.profile?.avatarUrl ?? null}
          actorEmail={actor.profile?.email ?? null}
          actorName={actor.profile?.displayName ?? null}
          platformRoleSlug={null}
          personalAccentColorHex={actor.profile?.platformAccentColorHex ?? null}
          personalPrimaryColorHex={
            actor.profile?.platformPrimaryColorHex ?? null
          }
          personalFontFamily={actor.profile?.platformFontFamily ?? null}
          switchableTenants={switchableTenants}
        >
          <PlatformAccessDenied />
        </PlatformShell>
      </>
    );
  }

  return (
    <>
      {brandingFontLink}
      <PlatformShell
        actorAvatarUrl={actor.profile?.avatarUrl ?? null}
        actorEmail={actor.profile?.email ?? null}
        actorName={actor.profile?.displayName ?? null}
        platformRoleSlug={platformMembership.roleTemplateSlug ?? null}
        personalAccentColorHex={actor.profile?.platformAccentColorHex ?? null}
        personalPrimaryColorHex={actor.profile?.platformPrimaryColorHex ?? null}
        personalFontFamily={actor.profile?.platformFontFamily ?? null}
        switchableTenants={switchableTenants}
      >
        {children}
      </PlatformShell>
    </>
  );
}

function PlatformShellSkeleton() {
  return (
    <div className="flex min-h-screen bg-background">
      <div className="hidden md:block md:w-[68px] lg:w-[280px] md:shrink-0 border-r bg-card" />
      <div className="flex flex-1 flex-col min-w-0">
        <div className="sticky top-0 z-30 h-14 border-b bg-background" />
        <main className="flex-1 min-h-0 overflow-y-auto" />
      </div>
    </div>
  );
}

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<PlatformShellSkeleton />}>
      <PlatformShellContent>{children}</PlatformShellContent>
    </Suspense>
  );
}
