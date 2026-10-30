"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { saveAssessmentSchema } from "@/features/admissions/assessment-schemas";
import {
  assertProspectPeriodMutable,
  periodMutabilityFailure,
} from "@/features/admissions/period-mutability";
import { z } from "zod";

export type AssessmentActionState = ActionResult<{ id: string }>;

function rpcFailure(error: { message?: string } | null, fallback: string) {
  const message = error?.message ?? "";
  if (message.includes("MODULE_DISABLED"))
    return fail("MODULE_DISABLED", "The required module is not active.");
  if (message.includes("NOT_FOUND"))
    return fail("NOT_FOUND", "This assessment is no longer available.");
  if (message.includes("INVALID_ACADEMIC_CONTEXT"))
    return fail(
      "VALIDATION_FAILED",
      "The selected academic session, term, or level is not valid.",
    );
  if (message.includes("INVALID_ASSESSMENT_TRANSITION"))
    return fail(
      "CONFLICT",
      "This assessment can no longer be changed. Refresh the application.",
    );
  if (message.includes("CONFLICT"))
    return fail(
      "CONFLICT",
      "This assessment changed elsewhere. Refresh before trying again.",
    );
  if (message.includes("FORBIDDEN") || message.includes("UNAUTHORIZED"))
    return fail("PERMISSION_DENIED", "You cannot change this assessment.");
  return fail("INTERNAL_ERROR", fallback);
}

export async function saveAssessment(
  _previous: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const parsed = saveAssessmentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the assessment details.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  const input = parsed.data;
  const permission = await requirePermission({
    tenantId: input.tenantId,
    permissionCode: "records.prospect.manage",
    moduleSlug: "admissions",
    allowSetupTenant: true,
  });
  if (!permission.ok) return permission;
  if (!permission.data.activeModuleSlugs.includes("records"))
    return fail("MODULE_DISABLED", "The Records module must be active.");
  const supabase = await createServerSupabaseClient();
  const period = await assertProspectPeriodMutable({
    supabase,
    tenantId: input.tenantId,
    prospectId: input.prospectId,
  });
  if (!period.ok) return periodMutabilityFailure(period.code);
  const payload = {
    title: input.title,
    scheduled_at: input.scheduledAt || null,
    status: input.status,
    score: input.score ?? null,
    maximum_score: input.maximumScore ?? null,
    outcome_reference: input.outcomeReference || null,
    notes: input.notes || null,
    academic_session_id: input.academicSessionId || null,
    academic_term_id: input.academicTermId || null,
    academic_level_id: input.academicLevelId || null,
  };
  const call = input.id
    ? supabase.rpc("update_admissions_assessment", {
        p_tenant_id: input.tenantId,
        p_tenant_slug: input.tenantSlug,
        p_id: input.id,
        p_prospect_id: input.prospectId,
        p_expected_updated_at: input.expectedUpdatedAt,
        p_payload: payload,
      })
    : supabase.rpc("create_admissions_assessment", {
        p_tenant_id: input.tenantId,
        p_tenant_slug: input.tenantSlug,
        p_prospect_id: input.prospectId,
        p_payload: payload,
      });
  const { data, error } = await call;
  const id = Array.isArray(data) ? data[0]?.id : undefined;
  if (error || !id)
    return rpcFailure(error, "The assessment could not be saved.");
  revalidatePath(`/${input.tenantSlug}/admissions/applications`);
  return ok({ id }, "Assessment saved.");
}

const cancelAssessmentSchema = z.object({
  tenantId: z.uuid(),
  tenantSlug: z.string().trim().min(1),
  id: z.uuid(),
  prospectId: z.uuid(),
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  confirmation: z.literal("confirm-assessment-cancel"),
});

export async function cancelAssessment(
  _previous: AssessmentActionState,
  formData: FormData,
): Promise<AssessmentActionState> {
  const parsed = cancelAssessmentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Choose a valid assessment.");
  const input = parsed.data;
  const permission = await requirePermission({
    tenantId: input.tenantId,
    permissionCode: "records.prospect.manage",
    moduleSlug: "admissions",
    allowSetupTenant: true,
  });
  if (!permission.ok) return permission;
  if (!permission.data.activeModuleSlugs.includes("records"))
    return fail("MODULE_DISABLED", "The Records module must be active.");
  const supabase = await createServerSupabaseClient();
  const period = await assertProspectPeriodMutable({
    supabase,
    tenantId: input.tenantId,
    prospectId: input.prospectId,
  });
  if (!period.ok) return periodMutabilityFailure(period.code);
  const { data, error } = await supabase.rpc("cancel_admissions_assessment", {
    p_tenant_id: input.tenantId,
    p_tenant_slug: input.tenantSlug,
    p_id: input.id,
    p_prospect_id: input.prospectId,
    p_expected_updated_at: input.expectedUpdatedAt,
  });
  const id = Array.isArray(data) ? data[0]?.id : undefined;
  if (error || !id)
    return rpcFailure(error, "The assessment could not be cancelled.");
  revalidatePath(`/${input.tenantSlug}/admissions/applications`);
  return ok({ id }, "Assessment cancelled.");
}
