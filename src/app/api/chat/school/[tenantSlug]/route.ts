import "server-only";

import { createChatModel } from "@/features/chat/adapters/model-factory";
import { createPgLimiter } from "@/features/chat/adapters/pg-limiter";
import { createSchoolSessionStore } from "@/features/chat/adapters/school-session";
import { createSupabaseStore } from "@/features/chat/adapters/supabase-store";
import { isSchoolAssistantEnabled } from "@/features/chat/server/assistant-enabled";
import { createSchoolToolData } from "@/features/chat/server/school-tool-data";
import {
  handleSchoolDelete,
  handleSchoolGet,
  handleSchoolPost,
  type SchoolDeps,
  type SchoolIdentity,
} from "@/features/chat/server/school-handler";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
} from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  resolveTenantContextBySlug,
  type TenantActorContext,
} from "@/lib/tenant/context";

type RouteContext = { params: Promise<{ tenantSlug: string }> };

// The tenant context is resolved once per request and reused by the tool data
// and the audit hook, so nothing downstream re-derives who the user is.
async function buildDeps(): Promise<{
  deps: SchoolDeps;
  contexts: Map<string, TenantActorContext>;
}> {
  const contexts = new Map<string, TenantActorContext>();
  const supabase = await createServerSupabaseClient();
  // Only the budget counters use the service role (the RPC is not callable by
  // a signed-in user); no tool or conversation read ever sees it (AD-8).
  const limiter = createPgLimiter(createServiceRoleSupabaseClient());

  const deps: SchoolDeps = {
    async identify(tenantSlug) {
      const result = await resolveTenantContextBySlug(tenantSlug);
      if (!result.ok) return null;
      const context = result.data;
      // A Platform actor acting through Platform authority has no membership
      // of their own in the school and gets no assistant here.
      if (!context.membership.id || context.membership.status !== "active") {
        return null;
      }
      contexts.set(context.actor.profileId, context);
      const identity: SchoolIdentity = {
        tenantId: context.tenant.id,
        tenantSlug: context.tenant.slug,
        schoolName: context.tenant.displayName,
        profileId: context.actor.profileId,
        role: context.membership.roleTemplateSlug,
        permissions: context.membership.permissionCodes,
        modules: context.activeModuleSlugs,
        assistantEnabled: await isSchoolAssistantEnabled(context.tenant.id),
      };
      return identity;
    },
    model: () => createChatModel(),
    store: () => createSupabaseStore(supabase),
    limiter,
    session: (identity) =>
      createSchoolSessionStore(supabase, {
        tenantId: identity.tenantId,
        userProfileId: identity.profileId,
      }),
    toolData: (identity) => {
      const context = contexts.get(identity.profileId);
      if (!context) throw new Error("Missing tenant context.");
      return createSchoolToolData(context);
    },
    async audit(identity, event) {
      const context = contexts.get(identity.profileId);
      if (!context) return;
      await recordAuditEvent({
        context,
        action: AUDIT_ACTIONS.ASSISTANT_TOOL_INVOKED,
        entityType: AUDIT_ENTITY_TYPES.ASSISTANT_TOOL,
        outcome:
          event.outcome === "success"
            ? AUDIT_OUTCOMES.SUCCESS
            : event.outcome === "denied"
              ? AUDIT_OUTCOMES.DENIED
              : AUDIT_OUTCOMES.FAILURE,
        source: AUDIT_SOURCES.ROUTE_HANDLER,
        // Tool name only: no arguments and no result bodies (AD-11).
        sourceMetadata: { tool: event.tool },
      });
    },
    env: process.env,
  };
  return { deps, contexts };
}

export async function POST(request: Request, { params }: RouteContext) {
  const { tenantSlug } = await params;
  const { deps } = await buildDeps();
  return handleSchoolPost(request, tenantSlug, deps);
}

export async function GET(request: Request, { params }: RouteContext) {
  const { tenantSlug } = await params;
  const { deps } = await buildDeps();
  return handleSchoolGet(request, tenantSlug, deps);
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const { tenantSlug } = await params;
  const { deps } = await buildDeps();
  return handleSchoolDelete(request, tenantSlug, deps);
}
