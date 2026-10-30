import "server-only";

import { AUDIT_ENTITY_TYPES, AUDIT_SOURCES } from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";

type AuthAuditAction =
  | "auth.sign_in.success"
  | "auth.sign_in.failure"
  | "auth.sign_out.success"
  | "auth.recovery.requested"
  | "auth.password.updated"
  | "auth.invitation.activation_failed";

type AuthAuditOutcome = "success" | "failure" | "pending";

export async function recordAuthAuditEvent(input: {
  action: AuthAuditAction;
  outcome: AuthAuditOutcome;
  actorAuthUserId?: string;
  actorProfileId?: string;
  requestId?: string;
  data?: Record<string, unknown>;
}) {
  const result = await recordAuditEvent({
    platformActor: {
      actorAuthUserId: input.actorAuthUserId ?? null,
      actorProfileId: input.actorProfileId ?? null,
    },
    action: input.action,
    entityType: AUDIT_ENTITY_TYPES.AUTH,
    outcome: input.outcome,
    requestId: input.requestId,
    source: AUDIT_SOURCES.NEXT_APP,
    sourceMetadata: {},
    data: input.data ?? {},
    critical: false,
  });

  if (!result.ok) {
    console.warn("Auth audit event could not be recorded.");
  }
}
