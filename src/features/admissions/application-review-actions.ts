"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import type { ProspectRecordActionState } from "@/features/records/prospect-action-states";
import {
  NON_ARCHIVED_PROSPECT_STATUS_VALUES,
  PROSPECT_ELIGIBILITY_STATUS_VALUES,
} from "@/features/records/prospect-constants";
import { authorizeProspectMutation } from "@/features/records/prospect-actions";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPublicAdmissionsApplication(sourceMetadata: unknown) {
  return (
    sourceMetadata !== null &&
    typeof sourceMetadata === "object" &&
    (sourceMetadata as Record<string, unknown>).route ===
      "/api/public-admissions"
  );
}

function metadataPeriodId(sourceMetadata: unknown) {
  if (!sourceMetadata || typeof sourceMetadata !== "object") return null;
  const value = (sourceMetadata as Record<string, unknown>).admission_period_id;
  return typeof value === "string" && UUID_PATTERN.test(value) ? value : null;
}

const decisionSchema = z.object({
  tenantId: z.uuid(),
  tenantSlug: z.string().trim().min(1),
  admissionPeriodId: z.uuid(),
  id: z.uuid(),
  status: z.enum(NON_ARCHIVED_PROSPECT_STATUS_VALUES),
  eligibilityStatus: z.enum(PROSPECT_ELIGIBILITY_STATUS_VALUES),
});

const bulkDecisionSchema = z
  .object({
    tenantId: z.uuid(),
    tenantSlug: z.string().trim().min(1),
    admissionPeriodId: z.uuid(),
    ids: z
      .array(z.uuid("Choose valid applications."))
      .min(1, "Select at least one application.")
      .max(100, "Select 100 or fewer applications at a time."),
    status: z.enum(NON_ARCHIVED_PROSPECT_STATUS_VALUES),
    eligibilityStatus: z.enum(PROSPECT_ELIGIBILITY_STATUS_VALUES),
  })
  .strict();

async function periodIsMutable(input: {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  tenantId: string;
  admissionPeriodId: string;
}) {
  const { data, error } = await input.supabase
    .from("admission_periods")
    .select("id,status")
    .eq("tenant_id", input.tenantId)
    .eq("id", input.admissionPeriodId)
    .single();
  if (error || !data) return { ok: false as const, code: "NOT_FOUND" };
  if (data.status === "closed" || data.status === "archived") {
    return { ok: false as const, code: "ADMISSION_PERIOD_READ_ONLY" };
  }
  return { ok: true as const };
}

function periodFailure(code: string) {
  if (code === "ADMISSION_PERIOD_READ_ONLY") {
    return fail(
      "CONFLICT",
      "Historical admission periods are read-only. Choose an active period before changing decisions.",
    );
  }
  return fail("NOT_FOUND", "Application not found.");
}

export async function updateApplicationDecision(
  _previous: ProspectRecordActionState,
  formData: FormData,
): Promise<ProspectRecordActionState> {
  const parsed = decisionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose valid decision values.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }
  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;
  const supabase = await createServerSupabaseClient();
  const { data: current, error: readError } = await supabase
    .from("prospects")
    .select(
      "first_name,last_name,email,phone,date_of_birth,admission_period_id,source_metadata",
    )
    .eq("tenant_id", parsed.data.tenantId)
    .eq("id", parsed.data.id)
    .single();
  if (readError || !current) return fail("NOT_FOUND", "Application not found.");
  if (!isPublicAdmissionsApplication(current.source_metadata)) {
    return fail("NOT_FOUND", "Application not found.");
  }
  const effectivePeriodId =
    current.admission_period_id ?? metadataPeriodId(current.source_metadata);
  if (effectivePeriodId !== parsed.data.admissionPeriodId) {
    return fail("NOT_FOUND", "Application not found.");
  }
  // Re-check mutability immediately before the write (not before the prospect
  // read above) so the gap between the period-status check and the actual
  // mutation is as small as possible.
  const period = await periodIsMutable({
    supabase,
    tenantId: parsed.data.tenantId,
    admissionPeriodId: parsed.data.admissionPeriodId,
  });
  if (!period.ok) return periodFailure(period.code);
  const { data, error } = await supabase.rpc("update_prospect_record", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_payload: {
      first_name: current.first_name,
      last_name: current.last_name,
      email: current.email,
      phone: current.phone,
      date_of_birth: current.date_of_birth,
      status: parsed.data.status,
      eligibility_status: parsed.data.eligibilityStatus,
    },
  });
  if (error || !data)
    return fail("INTERNAL_ERROR", "The decision could not be saved.");
  revalidatePath(`/${parsed.data.tenantSlug}/admissions/applications`);
  revalidatePath(
    `/${parsed.data.tenantSlug}/admissions/applications?period=${parsed.data.admissionPeriodId}`,
  );
  return ok({ id: parsed.data.id }, "Application decision updated.");
}

export async function bulkUpdateApplicationDecisions(input: {
  tenantId: string;
  tenantSlug: string;
  admissionPeriodId: string;
  ids: string[];
  status: string;
  eligibilityStatus: string;
}): Promise<ActionResult<{ updatedCount: number }>> {
  const parsed = bulkDecisionSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose valid bulk decision values.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }
  const permission = await authorizeProspectMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "bulk_update_admissions_application_decisions",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_admission_period_id: parsed.data.admissionPeriodId,
      p_ids: parsed.data.ids,
      p_status: parsed.data.status,
      p_eligibility_status: parsed.data.eligibilityStatus,
    },
  );

  if (error) {
    if (
      error.message.includes("ADMISSIONS_BULK_DECISION_EMPTY_SELECTION") ||
      error.message.includes("ADMISSIONS_BULK_DECISION_INVALID_SELECTION") ||
      error.message.includes("ADMISSIONS_BULK_DECISION_PERIOD_MISMATCH")
    ) {
      return fail(
        "VALIDATION_FAILED",
        "Select only non-converted public admissions applications.",
      );
    }
    if (error.message.includes("ADMISSIONS_BULK_DECISION_TOO_MANY")) {
      return fail(
        "VALIDATION_FAILED",
        "Select 100 or fewer applications at a time.",
      );
    }
    if (error.message.includes("ADMISSIONS_BULK_DECISION_INVALID_PAYLOAD")) {
      return fail("VALIDATION_FAILED", "Choose valid bulk decision values.");
    }
    if (error.message.includes("ADMISSION_PERIOD_READ_ONLY")) {
      return fail(
        "CONFLICT",
        "Historical admission periods are read-only. Choose an active period before changing decisions.",
      );
    }
    return fail(
      "INTERNAL_ERROR",
      "The selected applications could not be updated.",
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  const updatedCount =
    row && typeof row.updated_count === "number" ? row.updated_count : 0;

  revalidatePath(`/${parsed.data.tenantSlug}/admissions/applications`);
  revalidatePath(
    `/${parsed.data.tenantSlug}/admissions/applications?period=${parsed.data.admissionPeriodId}`,
  );
  return ok(
    { updatedCount },
    `${updatedCount} application${updatedCount === 1 ? "" : "s"} updated.`,
  );
}

export async function getApplicationDocumentUrl(input: {
  tenantId: string;
  prospectId: string;
  admissionPeriodId: string;
  answerId: string;
}): Promise<ActionResult<{ url: string }>> {
  const parsed = z
    .object({
      tenantId: z.uuid(),
      prospectId: z.uuid(),
      admissionPeriodId: z.uuid(),
      answerId: z.uuid(),
    })
    .safeParse(input);
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Choose a valid document.");
  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "records.prospect.read",
    moduleSlug: "admissions",
    allowSetupTenant: true,
  });
  if (!permission.ok) return permission;
  const supabase = await createServerSupabaseClient();
  const { data: answer, error } = await supabase
    .from("admissions_application_answers")
    .select("value")
    .eq("tenant_id", parsed.data.tenantId)
    .eq("prospect_id", parsed.data.prospectId)
    .or(
      `admission_period_id.eq.${parsed.data.admissionPeriodId},admission_period_id.is.null`,
    )
    .eq("id", parsed.data.answerId)
    .eq("kind", "document")
    .single();
  if (error || !answer) return fail("NOT_FOUND", "Document not found.");
  const service = createServiceRoleSupabaseClient();
  const { data, error: signingError } = await service.storage
    .from("admissions-documents")
    .createSignedUrl(answer.value, 60);
  if (signingError || !data?.signedUrl)
    return fail("INTERNAL_ERROR", "Document could not be opened.");
  return ok({ url: data.signedUrl });
}
