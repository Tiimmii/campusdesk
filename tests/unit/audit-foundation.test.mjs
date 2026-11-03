import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

function walk(dir) {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((entry) => {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);

    return stat.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

const requiredPaths = [
  "src/lib/audit/events.ts",
  "src/lib/audit/record-event.ts",
  "src/lib/audit/auth-events.ts",
  "src/lib/errors/action-result.ts",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const auditEvents = read("src/lib/audit/events.ts");
assert(
  auditEvents.includes('import "server-only";'),
  "Audit event constants should be server-only",
);
for (const token of [
  "AUDIT_ACTIONS",
  "AUDIT_OUTCOMES",
  "AUDIT_ENTITY_TYPES",
  "AUDIT_SOURCES",
  "AUDIT_MODULE_SLUGS",
  "describeAuditEvent",
  "auth.sign_in.success",
  "auth.sign_in.failure",
  "auth.sign_out.success",
  "auth.recovery.requested",
  "auth.password.updated",
  "tenant.created",
  "tenant.updated",
  "membership.created",
  "role_template_permission.updated",
  "module_activation.updated",
  "access_request.submitted",
  "access_request.status_updated",
  "audit.recorded",
]) {
  assert(
    auditEvents.includes(token),
    `Audit constants should include ${token}`,
  );
}

for (const forbiddenToken of [
  "payment.",
  "finance.",
  "admission.",
  "exam.",
  "assessment.",
]) {
  assert(
    !auditEvents.includes(forbiddenToken),
    `S1.5 must not add domain audit action ${forbiddenToken}`,
  );
}

const recordEvent = read("src/lib/audit/record-event.ts");
assert(
  recordEvent.includes('import "server-only";'),
  "Shared audit writer must be server-only",
);
for (const token of [
  "recordAuditEvent",
  "ActionResult",
  "ok(",
  "fail(",
  "AUDIT_WRITE_FAILED",
  "AUDIT_MODULE_NOT_FOUND",
  "TenantActorContext",
  "createServiceRoleSupabaseClient",
  "narrow service-role",
  "audit_events",
  "tenant_id",
  "actor_profile_id",
  "actor_auth_user_id",
  "membership_id",
  "module_id",
  "action",
  "entity_type",
  "entity_id",
  "outcome",
  "request_id",
  "ip_address",
  "user_agent",
  "source_metadata",
  "previous_values",
  "new_values",
  "data",
  "description",
  "modules",
  "moduleSlug",
  "maybeSingle",
  "redactAuditPayload",
]) {
  assert(
    recordEvent.includes(token),
    `Shared audit writer should include ${token}`,
  );
}

for (const secretToken of [
  "password",
  "token",
  "refresh_token",
  "access_token",
  "service_role",
  "authorization",
  "cookie",
  "secret",
]) {
  assert(
    recordEvent.toLowerCase().includes(secretToken),
    `Redaction should cover ${secretToken}`,
  );
}

assert(
  recordEvent.includes("context.tenant.id") &&
    recordEvent.includes("context.membership.id"),
  "Tenant-scoped audit events should use verified TenantActorContext",
);
assert(
  !recordEvent.includes("tenantId?: string"),
  "Shared audit writer must not accept raw tenantId input",
);
assert(
  !recordEvent.includes("isPlatformActor?: boolean"),
  "Shared audit writer must not trust caller-supplied platform booleans",
);
assert(
  recordEvent.includes("targetTenantId"),
  "Platform target-tenant audit writes should use explicit targetTenantId",
);
assert(
  recordEvent.includes("platformContext: TenantActorContext") &&
    recordEvent.includes("platformContext.actor.isPlatformActor") &&
    recordEvent.includes("TENANT_ACCESS_DENIED"),
  "Target tenant audit writes should require verified Platform platform context",
);
assert(
  recordEvent.includes("async function resolveModuleId") &&
    recordEvent.includes("try {"),
  "Module resolution should catch exceptions and return ActionResult failures",
);
assert(
  recordEvent.includes("platformActor") ||
    recordEvent.includes("actorAuthUserId"),
  "Platform/auth audit events should accept explicit actor fields",
);

const authAudit = read("src/lib/audit/auth-events.ts");
assert(
  authAudit.includes("recordAuditEvent"),
  "Auth audit wrapper should delegate to shared recordAuditEvent",
);
assert(
  authAudit.includes("entityType: AUDIT_ENTITY_TYPES.AUTH"),
  "Auth audit wrapper should preserve auth entity type",
);
assert(
  authAudit.includes("source: AUDIT_SOURCES.NEXT_APP"),
  "Auth audit wrapper should preserve next_app source",
);
assert(
  authAudit.includes("critical: false"),
  "Auth audit wrapper should keep non-critical safe failure behavior",
);
assert(
  !authAudit.includes('.from("audit_events").insert'),
  "Auth audit wrapper should not insert directly",
);

const actionResult = read("src/lib/errors/action-result.ts");
assert(
  actionResult.includes("AUDIT_WRITE_FAILED"),
  "ActionResult error codes should include AUDIT_WRITE_FAILED",
);
assert(
  actionResult.includes("AUDIT_MODULE_NOT_FOUND"),
  "ActionResult error codes should include AUDIT_MODULE_NOT_FOUND",
);

const migration = read("supabase/migrations/000001_platform_foundation.sql");
assert(
  migration.includes("create table public.audit_events"),
  "Audit events table should exist",
);
assert(
  migration.includes("audit_events_select_authenticated_member"),
  "Audit RLS policy should remain present",
);

const srcFiles = walk(path.join(root, "src")).filter((file) =>
  /\.(ts|tsx)$/.test(file),
);
for (const file of srcFiles) {
  const source = readFileSync(file, "utf8");
  const relative = path.relative(root, file);
  const importsServiceRole =
    source.includes("@/lib/supabase/service-role") ||
    source.includes("./service-role") ||
    source.includes("../service-role");

  if (importsServiceRole) {
    assert(
      relative.startsWith("src/lib/audit/") ||
        relative === "src/features/access-requests/service.ts" ||
        relative === "src/features/access-requests/provisioning-service.ts" ||
        relative === "src/features/access-requests/invitation-service.ts" ||
        relative === "src/features/records/staff-invitation-service.ts" ||
        relative === "src/features/records/student-invitation-service.ts" ||
        // s13-5b: guardian accounts mirror the student invitation-service
        // precedent exactly (auth.admin.inviteUserByEmail/resetPasswordForEmail
        // are only reachable via the service-role client).
        relative === "src/features/records/guardian-invitation-service.ts" ||
        // AI chat: visitors have no login, so the landing route and the
        // retention job (AD-4, AD-5) are the only chat code allowed to hold the
        // service role. School-surface tools must never import it (AD-8).
        relative === "src/app/api/chat/landing/route.ts" ||
        relative === "src/app/api/chat/school/[tenantSlug]/route.ts" ||
        relative === "src/lib/inngest/functions/chat-retention.ts" ||
        relative === "src/lib/inngest/functions/staff-bulk-import.ts" ||
        relative === "src/lib/inngest/functions/student-bulk-import.ts" ||
        relative === "src/lib/inngest/functions/prospect-bulk-import.ts" ||
        relative === "src/features/admissions/public-portal-queries.ts" ||
        relative === "src/features/admissions/public-portal-service.ts" ||
        relative === "src/features/admissions/application-review-actions.ts" ||
        // S11-3 (Story 7.3): every in-session assessment RPC is
        // service_role-only (Resolved Decision 1) - an access-code
        // participant may have no auth.uid() at all, so these three files
        // are a deliberate, reasoned extension of this allowlist, not
        // scope creep.
        relative ===
          "src/features/examinations/assessment-session-actions.ts" ||
        relative ===
          "src/features/examinations/public-assessment-entry-queries.ts" ||
        relative ===
          "src/lib/inngest/functions/assessment-status-transitions.ts" ||
        // Identity account management (ICT/School Admin credential resets):
        // auth.admin.updateUserById is only reachable via the service-role
        // client, matching this codebase's existing invitation-service
        // precedent - a deliberate extension, not scope creep.
        relative === "src/features/records/account-management-service.ts" ||
        // Admissions <-> Examinations integration, Phase 2 (delivery,
        // 000092/000093): a prospect has no auth.uid() at all (no login
        // until conversion), so every in-session admissions exam RPC is
        // service_role-only too - a deliberate extension of the exact same
        // S11-3 reasoning above, not scope creep.
        relative === "src/features/admissions/exam-session-actions.ts" ||
        relative ===
          "src/features/admissions/public-admissions-exam-entry-queries.ts" ||
        // Session support follow-up: force_submit_admissions_exam_session
        // (staff-facing, authenticated client) must still trigger
        // auto_grade_admissions_exam_session_answers afterward, which is
        // service_role-only (system-triggered) - identical reasoning to
        // forceSubmitAssessmentSession's own service-role follow-up call.
        relative ===
          "src/features/admissions/exam-session-support-actions.ts" ||
        // Platform team invitations: mirrors the student/staff/guardian
        // invitation-service precedent exactly - claim/finalize RPCs are
        // service_role-only, called from a TS service that also invokes
        // auth.admin.inviteUserByEmail/resetPasswordForEmail.
        relative ===
          "src/features/platform-team/platform-invitation-service.ts" ||
        // Story 10.3: the background broadcast-send job has no cookie-based
        // session (Inngest runs outside any request context) - every RPC it
        // calls (mark_broadcast_sending, get_broadcast_send_payload,
        // record_broadcast_send_results, complete_broadcast_send) is
        // service_role-only by design (000138), matching the existing
        // *-bulk-import.ts Inngest functions already on this allowlist.
        relative === "src/lib/inngest/functions/broadcast-send.ts" ||
        // Same job also needs the sending tenant's branding (logo/colors)
        // for the email it renders - get_tenant_branding_for_send is
        // likewise service_role-only (000138), since public.tenants has far
        // more sensitive columns than a blanket table grant would be
        // comfortable exposing to service_role.
        relative === "src/features/branding/queries.ts" ||
        // Story 10.4: the background notification-send job mirrors
        // broadcast-send.ts's exact shape - no cookie-based session, every
        // RPC it calls (get_pending_notification_emails,
        // record_notification_email_results) is service_role-only by
        // design (000139), and it reuses get_tenant_branding_for_send for
        // the same reason broadcast-send.ts already does.
        relative === "src/lib/inngest/functions/notification-send.ts" ||
        // Story 10.5: the public admissions submission route has no
        // session at all (an applicant is never authenticated) - the
        // billing trigger and its background send job both need
        // service-role RPCs (bill_prospect_application_confirmation,
        // get_prospect_confirmation_send_payload,
        // mark_prospect_confirmation_email_result), mirroring
        // broadcast-send.ts's/notification-send.ts's exact reasoning.
        relative ===
          "src/features/admissions/prospect-confirmation-trigger.ts" ||
        relative === "src/lib/inngest/functions/prospect-confirmation-send.ts",
      `Service-role import must stay audit/request-access scoped: ${relative}`,
    );
    assert(
      !source.trimStart().startsWith('"use client"'),
      `Client file imports service role: ${relative}`,
    );
    assert(
      !source.trimStart().startsWith("'use client'"),
      `Client file imports service role: ${relative}`,
    );
  }
}

console.log("Audit foundation verified.");
