"use server";

import { revalidatePath } from "next/cache";

import { recordAuditEvent } from "@/lib/audit/record-event";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
} from "@/lib/audit/events";
import { isPlatformMembership } from "@/lib/authorization/roles";
import { getCurrentProfile } from "@/lib/auth/current-profile";
import { fail, ok } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { AccessRequestDecisionState } from "@/features/access-requests/action-states";
import { accessRequestDecisionSchema } from "@/features/access-requests/schemas";

type AccessRequestDecisionRow = {
  id: string;
  status: string;
  notes: string | null;
};

export async function requirePlatformActorForAccessRequestDecision() {
  const actor = await getCurrentProfile();

  if (actor.status === "unauthenticated") {
    return fail("UNAUTHENTICATED", "Sign in to update access requests.");
  }

  if (actor.status !== "resolved") {
    return fail(
      "FORBIDDEN",
      "Your account cannot update Platform access requests.",
    );
  }

  const platformMembership = actor.memberships.find(
    ({ roleTemplateSlug, tenantType, tenantStatus, tenantDeletedAt }) =>
      isPlatformMembership({
        roleTemplateSlug,
        tenantType,
        tenantStatus,
        tenantDeletedAt,
      }),
  );

  return platformMembership
    ? ok({ ...actor, platformMembership })
    : fail("FORBIDDEN", "Your account cannot update Platform access requests.");
}

function parseDecisionFormData(formData: FormData) {
  return accessRequestDecisionSchema.safeParse({
    requestId: formData.get("requestId"),
    status: formData.get("status"),
    notes: formData.get("notes") ?? "",
  });
}

export async function updateAccessRequestDecision(
  _previousState: AccessRequestDecisionState,
  formData: FormData,
): Promise<AccessRequestDecisionState> {
  const parsed = parseDecisionFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the decision fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const actor = await requirePlatformActorForAccessRequestDecision();
  if (!actor.ok) {
    return actor;
  }

  const supabase = await createServerSupabaseClient();
  const { data: existing, error: loadError } = await supabase
    .from("access_requests")
    .select("id, status, notes")
    .eq("id", parsed.data.requestId)
    .maybeSingle();

  if (loadError) {
    return fail("INTERNAL_ERROR", "Access request could not be loaded.");
  }

  if (!existing) {
    return fail("NOT_FOUND", "Access request could not be found.");
  }

  const reviewedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await supabase
    .from("access_requests")
    .update({
      status: parsed.data.status,
      notes: parsed.data.notes,
      reviewed_by_profile_id: actor.data.profile.id,
      reviewed_at: reviewedAt,
      updated_at: reviewedAt,
    })
    .eq("id", parsed.data.requestId)
    .select("id, status, notes, reviewed_by_profile_id, reviewed_at")
    .maybeSingle();

  if (updateError || !updated) {
    return fail(
      "INTERNAL_ERROR",
      "Access request decision could not be saved.",
    );
  }

  const previous = existing as AccessRequestDecisionRow;
  const auditResult = await recordAuditEvent({
    platformActor: {
      actorAuthUserId: actor.data.user.id,
      actorProfileId: actor.data.profile.id,
      membershipId: actor.data.platformMembership.id,
    },
    action: AUDIT_ACTIONS.ACCESS_REQUEST_STATUS_UPDATED,
    entityType: AUDIT_ENTITY_TYPES.ACCESS_REQUEST,
    entityId: parsed.data.requestId,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    moduleSlug: AUDIT_MODULE_SLUGS.PLATFORM,
    source: AUDIT_SOURCES.SERVER_ACTION,
    previousValues: {
      status: previous.status,
      notes: previous.notes ?? "",
    },
    newValues: {
      status: parsed.data.status,
      notes: parsed.data.notes,
    },
    description: "Access request decision was updated.",
    critical: true,
  });

  if (!auditResult.ok) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Decision was saved, but the audit event could not be recorded. Refresh before making another change.",
    );
  }

  revalidatePath("/platform/access-requests");
  revalidatePath(`/platform/access-requests/${parsed.data.requestId}`);

  return ok(
    {
      requestId: parsed.data.requestId,
      status: parsed.data.status,
      notes: parsed.data.notes,
      reviewedByProfileId: actor.data.profile.id,
      reviewedAt,
    },
    "Access request decision updated.",
  );
}
