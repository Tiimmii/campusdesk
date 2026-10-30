import "server-only";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import {
  AUDIT_SOURCES,
  describeAuditEvent,
  type AuditAction,
  type AuditEntityType,
  type AuditOutcome,
  type AuditSource,
} from "@/lib/audit/events";
import type { TenantActorContext } from "@/lib/tenant/context";

type JsonObject = Record<string, unknown>;

type AuditActorInput = {
  actorAuthUserId?: string | null;
  actorProfileId?: string | null;
  membershipId?: string | null;
  verifiedPlatformActor?: boolean;
};

type AuditContextInput =
  | {
      context: TenantActorContext;
      platformContext?: never;
      targetTenantId?: never;
      platformActor?: never;
    }
  | {
      context?: never;
      platformContext: TenantActorContext;
      targetTenantId?: string | null;
      platformActor?: never;
    }
  | {
      context?: never;
      platformContext?: never;
      targetTenantId?: string | null;
      platformActor?: AuditActorInput;
    };

export type RecordAuditEventInput = AuditContextInput & {
  action: AuditAction | string;
  entityType: AuditEntityType | string;
  entityId?: string | null;
  outcome: AuditOutcome;
  moduleSlug?: string;
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
  source?: AuditSource;
  sourceMetadata?: JsonObject;
  previousValues?: JsonObject | null;
  newValues?: JsonObject | null;
  data?: JsonObject;
  description?: string;
  critical?: boolean;
};

export type RecordedAuditEvent = {
  id?: string;
  action: string;
  outcome: AuditOutcome;
};

const AUDIT_WRITE_FAILED_MESSAGE = "Audit event could not be recorded.";
const AUDIT_MODULE_NOT_FOUND_MESSAGE = "Audit module could not be resolved.";
const REDACTED = "[REDACTED]";
const SECRET_KEY_PATTERN =
  /password|token|refresh_token|access_token|service_role|authorization|cookie|secret/i;

function redactAuditPayload<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactAuditPayload(item)) as T;
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as JsonObject).map(([key, entryValue]) => [
      key,
      SECRET_KEY_PATTERN.test(key) ? REDACTED : redactAuditPayload(entryValue),
    ]),
  ) as T;
}

async function resolveModuleId(moduleSlug?: string) {
  if (!moduleSlug) {
    return ok<string | null>(null);
  }

  try {
    const supabase = createServiceRoleSupabaseClient();
    const { data, error } = await supabase
      .from("modules")
      .select("id")
      .eq("slug", moduleSlug)
      .maybeSingle();

    if (error || !data?.id) {
      return fail("AUDIT_MODULE_NOT_FOUND", AUDIT_MODULE_NOT_FOUND_MESSAGE);
    }

    return ok(data.id as string);
  } catch {
    return fail("AUDIT_WRITE_FAILED", AUDIT_WRITE_FAILED_MESSAGE);
  }
}

function actorFields(input: RecordAuditEventInput): ActionResult<{
  tenantId: string | null;
  actorProfileId: string | null;
  actorAuthUserId: string | null;
  membershipId: string | null;
}> {
  if ("context" in input && input.context) {
    return ok({
      tenantId: input.context.tenant.id,
      actorProfileId: input.context.actor.profileId,
      actorAuthUserId: input.context.actor.userId,
      membershipId: input.context.membership.id || null,
    });
  }

  if ("platformContext" in input && input.platformContext) {
    if (!input.platformContext.actor.isPlatformActor) {
      return fail(
        "TENANT_ACCESS_DENIED",
        "Audit target tenant requires verified platform authority.",
      );
    }

    return ok({
      tenantId: input.targetTenantId ?? null,
      actorProfileId: input.platformContext.actor.profileId,
      actorAuthUserId: input.platformContext.actor.userId,
      membershipId: input.platformContext.membership.id || null,
    });
  }

  if (input.platformActor?.verifiedPlatformActor && input.targetTenantId) {
    return ok({
      tenantId: input.targetTenantId,
      actorProfileId: input.platformActor.actorProfileId ?? null,
      actorAuthUserId: input.platformActor.actorAuthUserId ?? null,
      membershipId: input.platformActor.membershipId ?? null,
    });
  }

  if (input.targetTenantId) {
    return fail(
      "TENANT_ACCESS_DENIED",
      "Audit target tenant requires verified platform authority.",
    );
  }

  return ok({
    tenantId: null,
    actorProfileId: input.platformActor?.actorProfileId ?? null,
    actorAuthUserId: input.platformActor?.actorAuthUserId ?? null,
    membershipId: input.platformActor?.membershipId ?? null,
  });
}

export async function recordAuditEvent(
  input: RecordAuditEventInput,
): Promise<ActionResult<RecordedAuditEvent>> {
  const moduleResult = await resolveModuleId(input.moduleSlug);
  if (!moduleResult.ok) {
    return moduleResult;
  }

  const fieldsResult = actorFields(input);
  if (!fieldsResult.ok) {
    return fieldsResult;
  }

  const fields = fieldsResult.data;
  const description = describeAuditEvent(input.action, input.description);
  const data = redactAuditPayload({
    ...(input.data ?? {}),
    description,
  });

  try {
    // Audit inserts need to survive ordinary tenant RLS boundaries, so this narrow service-role
    // use is isolated to the audit helper and writes only the shared audit_events table.
    const supabase = createServiceRoleSupabaseClient();

    // Live-caught fix: callers like recordAuthAuditEvent (auth.sign_in.success,
    // auth.sign_out.success, auth.password.updated) only ever resolve an
    // actorAuthUserId at their call site, not a profile id - so actor_profile_id
    // landed null on every one of those rows even though the acting user was
    // known, and the audit views' user_profiles join (keyed on actor_profile_id)
    // fell back to "System" for all of them. Resolve it here once, generically,
    // for any caller in the same position rather than patching each call site.
    let actorProfileId = fields.actorProfileId;
    if (!actorProfileId && fields.actorAuthUserId) {
      const { data: profile } = await supabase
        .from("user_profiles")
        .select("id")
        .eq("auth_user_id", fields.actorAuthUserId)
        .maybeSingle();
      actorProfileId = (profile?.id as string | undefined) ?? null;
    }

    const { data: inserted, error } = await supabase
      .from("audit_events")
      .insert({
        tenant_id: fields.tenantId,
        actor_profile_id: actorProfileId,
        actor_auth_user_id: fields.actorAuthUserId,
        membership_id: fields.membershipId,
        module_id: moduleResult.data,
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,
        outcome: input.outcome,
        request_id: input.requestId ?? null,
        ip_address: input.ipAddress ?? null,
        user_agent: input.userAgent ?? null,
        source: input.source ?? AUDIT_SOURCES.NEXT_APP,
        source_metadata: redactAuditPayload(input.sourceMetadata ?? {}),
        previous_values: input.previousValues
          ? redactAuditPayload(input.previousValues)
          : null,
        new_values: input.newValues
          ? redactAuditPayload(input.newValues)
          : null,
        data,
      })
      .select("id")
      .maybeSingle();

    if (error) {
      throw error;
    }

    return ok({
      id: inserted?.id as string | undefined,
      action: input.action,
      outcome: input.outcome,
    });
  } catch {
    console.warn("Audit event could not be recorded.", {
      requestId: input.requestId,
      critical: Boolean(input.critical),
    });

    return fail("AUDIT_WRITE_FAILED", AUDIT_WRITE_FAILED_MESSAGE, {
      requestId: input.requestId,
    });
  }
}
