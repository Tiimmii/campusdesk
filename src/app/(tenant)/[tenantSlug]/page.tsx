import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loadDesk } from "@/features/desk/desk-queries";
import { DeskView } from "@/features/desk/components/desk-view";
import {
  fetchRecentNotifications,
  type NotificationRow,
} from "@/features/notifications/queries";

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

// Rework phase 1: the tenant root is "Today", one queue of work built from
// the viewer's permissions (features/desk/desk-queries.ts), replacing the
// eight role-switched stat-card dashboards that used to live here.

function TenantAccessUnavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <h1 className="font-display text-3xl font-extrabold">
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
      <h1 className="font-display text-3xl font-extrabold">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates
        this school.
      </p>
    </section>
  );
}

async function loadNotifications(tenantId: string): Promise<NotificationRow[]> {
  try {
    const supabase = await createServerSupabaseClient();
    const result = await fetchRecentNotifications(
      supabase as unknown as Parameters<typeof fetchRecentNotifications>[0],
      tenantId,
    );
    return result.rows.slice(0, 6);
  } catch {
    return [];
  }
}

async function TodayContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const { tenantSlug } = await params;
  const status = firstParam(((await searchParams) ?? {}).status);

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

  const [desk, notifications] = await Promise.all([
    loadDesk(context.data),
    loadNotifications(context.data.tenant.id),
  ]);
  const role = context.data.membership.roleTemplateSlug;
  const supportNote =
    role === "student" || role === "parent_guardian"
      ? "Need help with any of this? Contact your school directly; there is no in-app support request yet."
      : null;
  const firstName =
    context.data.actor.displayName?.trim().split(/\s+/)[0] ?? null;

  return (
    <>
      {status === "account-activated" ? (
        <div className="mx-auto w-full max-w-6xl px-4 pt-6 sm:px-6 lg:px-8">
          <FeedbackMessage tone="success">
            Your account is now active. Welcome to{" "}
            {context.data.tenant.displayName ?? tenantSlug}.
          </FeedbackMessage>
        </div>
      ) : null}
      <DeskView
        desk={desk}
        firstName={firstName}
        notifications={notifications}
        supportNote={supportNote}
      />
    </>
  );
}

export default function TodayPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<PageContentSkeleton />}>
      <TodayContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
