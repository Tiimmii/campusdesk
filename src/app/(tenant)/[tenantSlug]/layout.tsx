import { Suspense } from "react";
import type { ReactNode } from "react";
import { connection } from "next/server";

import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { getCurrentProfile } from "@/lib/auth/current-profile";
import { getSwitchableTenants } from "@/lib/auth/switchable-tenants";
import { TenantShell } from "@/components/app-shell/tenant-shell";
import type { TenantStatus } from "@/components/app-shell/tenant-context-band";
import { getCurrentTenantBranding } from "@/features/branding/queries";
import { isSchoolAssistantEnabled } from "@/features/chat/server/assistant-enabled";
import { GOOGLE_FONTS_HREF } from "@/features/branding/font-stacks";

type TenantLayoutProps = {
  children: ReactNode;
  params: Promise<{ tenantSlug: string }>;
};

const VALID_TENANT_STATUSES: ReadonlyArray<string> = [
  "active",
  "suspended",
  "setup",
  "archived",
];

function coerceTenantStatus(status: string): TenantStatus {
  return VALID_TENANT_STATUSES.includes(status)
    ? (status as TenantStatus)
    : "setup";
}

function TenantAccessDenied() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Workspace access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile. Contact your administrator if you expected access.
      </p>
    </section>
  );
}

function TenantSuspendedNotice() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates
        this workspace. Contact your Platform administrator for assistance.
      </p>
    </section>
  );
}

function TenantArchivedNotice() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium tracking-[0.2em] text-muted-foreground">
        Workspace archived
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is archived.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        This workspace is no longer active. Contact your Platform administrator
        for assistance.
      </p>
    </section>
  );
}

function TenantShellSkeleton() {
  return (
    <div className="flex h-dvh bg-background">
      <div className="hidden md:block md:w-[68px] lg:w-[280px] md:shrink-0 border-r bg-card" />
      <div className="flex flex-1 flex-col min-w-0">
        <div className="sticky top-0 z-30 h-14 border-b bg-background" />
        <main className="flex-1 min-h-0 overflow-y-auto" />
      </div>
    </div>
  );
}

async function TenantShellContent({ children, params }: TenantLayoutProps) {
  await connection();
  const { tenantSlug } = await params;

  // Resolved once here (not per-branch below) so the switcher shows up even
  // on the access-denied/suspended/archived branches - getCurrentProfile()
  // is request-cached, so resolveTenantContextBySlug's own internal call
  // pays this cost once regardless.
  const profile = await getCurrentProfile();
  const switchableTenants =
    profile.status === "resolved"
      ? getSwitchableTenants(profile.memberships)
      : [];

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    // No resolved tenant.id here - branding cannot be fetched (Resolved
    // Decision 4), fall back to the default CampusDesk tokens (AC4).
    return (
      <TenantShell
        tenantSlug={tenantSlug}
        tenantName={tenantSlug}
        tenantStatus="setup"
        roleTemplateSlug={null}
        scope={{}}
        activeModuleSlugs={[]}
        permissionCodes={[]}
        actorName={null}
        switchableTenants={switchableTenants}
        logoUrl={null}
        primaryColorHex={null}
        accentColorHex={null}
        fontFamily={null}
      >
        <TenantAccessDenied />
      </TenantShell>
    );
  }

  const { tenant, actor, membership, activeModuleSlugs } = context.data;
  const tenantName = tenant.displayName ?? tenant.slug;
  const tenantStatus = coerceTenantStatus(tenant.status);

  // Story 8.2: fetched once here (not per-page, unlike the 3 existing
  // page-level consumers of getCurrentTenantBranding) so the shell chrome
  // itself - not just individual page content - reflects the tenant's
  // branding. A branding fetch failure must never block the dashboard from
  // rendering (same "never block on a broken logo" principle the query
  // function's own logo-signing already follows) - fall back to "no
  // branding configured" and let AC4's default-token fallback handle it.
  let logoUrl: string | null = null;
  let primaryColorHex: string | null = null;
  // s12-3: accentColor is the tenant's sidebar/top-bar background fill -
  // confirmed via branding-form.tsx's own BrandingPreview widget (the
  // established, pre-existing spec for what tenant branding should look
  // like) and its "Backward compat: existing tenants store accentColor
  // only" comment in queries.ts, which makes clear accentColor - not
  // primaryColor - was always the shell's intended nav-surface color.
  // primaryColor stays the --primary buttons/active-state color (s12-2).
  let accentColorHex: string | null = null;
  let fontFamily: string | null = null;
  try {
    const branding = await getCurrentTenantBranding(tenant.id);
    logoUrl = branding.logoUrl;
    primaryColorHex = branding.primaryColor;
    accentColorHex = branding.accentColor;
    fontFamily = branding.fontFamily;
  } catch (error) {
    console.error(
      `[tenant-shell] failed to load branding for tenant ${tenant.id}:`,
      error,
    );
  }
  const brandingFontLink = fontFamily ? (
    <link href={GOOGLE_FONTS_HREF} rel="stylesheet" />
  ) : null;

  if (tenant.status === "suspended") {
    return (
      <>
        {brandingFontLink}
        <TenantShell
          tenantSlug={tenantSlug}
          tenantId={tenant.id}
          tenantName={tenantName}
          tenantStatus="suspended"
          roleTemplateSlug={membership.roleTemplateSlug}
          scope={membership.scope}
          activeModuleSlugs={[]}
          permissionCodes={membership.permissionCodes}
          actorAvatarUrl={actor.avatarUrl}
          actorEmail={actor.email}
          actorName={actor.displayName}
          switchableTenants={switchableTenants}
          logoUrl={logoUrl}
          primaryColorHex={primaryColorHex}
          accentColorHex={accentColorHex}
          fontFamily={fontFamily}
        >
          <TenantSuspendedNotice />
        </TenantShell>
      </>
    );
  }

  if (tenant.status === "archived") {
    return (
      <>
        {brandingFontLink}
        <TenantShell
          tenantSlug={tenantSlug}
          tenantId={tenant.id}
          tenantName={tenantName}
          tenantStatus="archived"
          roleTemplateSlug={membership.roleTemplateSlug}
          scope={membership.scope}
          activeModuleSlugs={[]}
          permissionCodes={membership.permissionCodes}
          actorAvatarUrl={actor.avatarUrl}
          actorEmail={actor.email}
          actorName={actor.displayName}
          switchableTenants={switchableTenants}
          logoUrl={logoUrl}
          primaryColorHex={primaryColorHex}
          accentColorHex={accentColorHex}
          fontFamily={fontFamily}
        >
          <TenantArchivedNotice />
        </TenantShell>
      </>
    );
  }

  const assistantEnabled = await isSchoolAssistantEnabled(tenant.id);

  return (
    <>
      {brandingFontLink}
      <TenantShell
        tenantSlug={tenantSlug}
        tenantId={tenant.id}
        assistantEnabled={assistantEnabled}
        tenantName={tenantName}
        tenantStatus={tenantStatus}
        roleTemplateSlug={membership.roleTemplateSlug}
        scope={membership.scope}
        activeModuleSlugs={activeModuleSlugs}
        permissionCodes={membership.permissionCodes}
        actorAvatarUrl={actor.avatarUrl}
        actorEmail={actor.email}
        actorName={actor.displayName}
        switchableTenants={switchableTenants}
        logoUrl={logoUrl}
        primaryColorHex={primaryColorHex}
        accentColorHex={accentColorHex}
        fontFamily={fontFamily}
      >
        {children}
      </TenantShell>
    </>
  );
}

export default function TenantLayout({ children, params }: TenantLayoutProps) {
  return (
    <Suspense fallback={<TenantShellSkeleton />}>
      <TenantShellContent params={params}>{children}</TenantShellContent>
    </Suspense>
  );
}
