"use server";

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { recordAuditEvent } from "@/lib/audit/record-event";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_OUTCOMES,
  AUDIT_SOURCES,
} from "@/lib/audit/events";

// A school administrator switches the school assistant on or off (FR-17).
// The RPC re-checks institution_profile.manage in the database.
export async function setSchoolAssistantEnabled(
  tenantSlug: string,
  enabled: boolean,
): Promise<ActionResult<{ enabled: boolean }>> {
  if (typeof enabled !== "boolean") {
    return fail("VALIDATION_FAILED", "Choose on or off.");
  }
  const context = await resolveTenantContextBySlug(tenantSlug);
  if (!context.ok) return fail("FORBIDDEN", "Access is unavailable.");

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("chat_set_tenant_assistant", {
    p_tenant_id: context.data.tenant.id,
    p_enabled: enabled,
  });
  if (error) {
    return fail(
      error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "INTERNAL_ERROR",
      error.message.includes("FORBIDDEN")
        ? "Only a school administrator can change this."
        : "The setting could not be saved.",
    );
  }

  await recordAuditEvent({
    context: context.data,
    action: AUDIT_ACTIONS.ASSISTANT_SETTING_UPDATED,
    entityType: AUDIT_ENTITY_TYPES.ASSISTANT_TOOL,
    outcome: AUDIT_OUTCOMES.SUCCESS,
    source: AUDIT_SOURCES.SERVER_ACTION,
    newValues: { assistantEnabled: enabled },
  });

  revalidatePath(`/${tenantSlug}`, "layout");
  return ok({ enabled });
}
