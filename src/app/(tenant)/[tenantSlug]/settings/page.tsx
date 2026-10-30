import { Suspense } from "react";
import { connection } from "next/server";

import { SchoolTenantSettings } from "@/features/tenants/school-tenant-settings";
import { getSchoolTenantSettingsByContext } from "@/features/tenants/school-settings-queries";
import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";

function TenantSettingsFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary
  // loading signal now - this neutral skeleton only exists to avoid a
  // blank content flash between the shell rendering and real content
  // arriving, not to explain what's happening (no "Verifying access"
  // text - see the s7-support hardening doc's access-check theme).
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

function TenantSuspendedState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates this
        school.
      </p>
    </section>
  );
}

async function TenantSettingsPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (context.data.tenant.status === "suspended") {
    return <TenantSuspendedState />;
  }

  if (context.data.membership.roleTemplateSlug !== "school_administrator") {
    return <TenantAccessUnavailable />;
  }

  const settings = await getSchoolTenantSettingsByContext(context.data);

  if (!settings) {
    return <TenantAccessUnavailable />;
  }

  return (
    <section className="mx-auto w-full max-w-6xl px-6 py-10 lg:px-8">
      <SchoolTenantSettings settings={settings} />
    </section>
  );
}

export default function TenantSettingsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<TenantSettingsFallback />}>
      <TenantSettingsPageContent params={params} />
    </Suspense>
  );
}
