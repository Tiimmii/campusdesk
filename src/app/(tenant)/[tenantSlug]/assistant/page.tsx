import { Suspense } from "react";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import AssistantToggle from "@/features/chat/components/assistant-toggle";
import { isSchoolAssistantEnabled } from "@/features/chat/server/assistant-enabled";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";

function Unavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <h1 className="font-display text-3xl font-extrabold">
        This page is not available.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Only a school administrator can change the assistant settings.
      </p>
    </section>
  );
}

async function AssistantSettingsContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;
  const context = await resolveTenantContextBySlug(tenantSlug);
  if (!context.ok) return <Unavailable />;

  const { membership, tenant } = context.data;
  const allowed =
    membership.roleTemplateSlug === "school_administrator" ||
    membership.permissionCodes.includes("institution_profile.manage");
  if (!allowed) return <Unavailable />;

  const envOff =
    process.env.CHAT_SCHOOL_ENABLED?.trim().toLowerCase() === "false";
  const enabled = await isSchoolAssistantEnabled(tenant.id);

  return (
    <section className="mx-auto w-full max-w-2xl space-y-6 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <h1 className="font-display text-3xl font-extrabold">Assistant</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          The assistant answers questions about your school in a side panel. It
          can only look things up, and only what the person asking is already
          allowed to see: a parent sees their own children, a teacher sees their
          own marking. Conversations are saved for the person who had them.
        </p>
      </div>
      <AssistantToggle
        tenantSlug={tenantSlug}
        enabled={enabled}
        lockedByPlatform={envOff}
      />
    </section>
  );
}

export default function AssistantSettingsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<PageContentSkeleton />}>
      <AssistantSettingsContent params={params} />
    </Suspense>
  );
}
