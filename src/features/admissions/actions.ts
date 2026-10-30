"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { AdmissionsRequirementActionState } from "@/features/admissions/action-states";
import {
  archiveAdmissionsRequirementSchema,
  copyAdmissionsRequirementsSchema,
  createAdmissionsRequirementSchema,
  initializeAdmissionsRequirementsSchema,
  updateAdmissionsRequirementSchema,
} from "@/features/admissions/schemas";

const PERMISSION_CODE = "admissions.requirements.manage";
const MODULE_SLUG = "admissions";

type AdmissionsRequirementRpcRow = { id: string };

async function authorizeMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_CODE,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant admissions configuration requires a matching school tenant membership.",
    );
  }

  return permission;
}

function admissionsRequirementsPath(tenantSlug: string) {
  return `/${tenantSlug}/admissions/requirements`;
}

function periodRequirementsPath(tenantSlug: string, admissionPeriodId: string) {
  return `/${tenantSlug}/admissions/requirements?period=${admissionPeriodId}`;
}

function admissionsPath(tenantSlug: string) {
  return `/${tenantSlug}/admissions`;
}

function rpcRow(data: unknown): AdmissionsRequirementRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as AdmissionsRequirementRpcRow).id === "string") {
    return row as AdmissionsRequirementRpcRow;
  }
  return null;
}

// The write RPCs raise stable, prefixed exception codes - map each back to
// the ActionResult shape the UI handles, mirroring
// academic-structure/actions.ts's mapAcademicStructureRpcError exactly.
function mapAdmissionsRequirementRpcError(
  message: string,
  options: { notFoundMessage?: string } = {},
): AdmissionsRequirementActionState {
  if (message.includes("ADMISSIONS_REQUIREMENTS_DUPLICATE_FIELD_REQUIREMENT")) {
    return fail(
      "VALIDATION_FAILED",
      "This field is already a requirement for this tenant.",
      { fieldErrors: { fieldKey: ["This field is already required."] } },
    );
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_INVALID_FIELD_KEY")) {
    return fail("VALIDATION_FAILED", "Choose a valid field.", {
      fieldErrors: { fieldKey: ["Choose a valid field."] },
    });
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_LABEL_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter a label for this requirement.", {
      fieldErrors: { label: ["Enter a label for this requirement."] },
    });
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_INVALID_KIND")) {
    return fail("VALIDATION_FAILED", "Choose a valid requirement kind.");
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_INVALID_PAYLOAD")) {
    return fail("VALIDATION_FAILED", "Check the highlighted fields.");
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This requirement is already archived.");
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_NOT_FOUND")) {
    const notFound = options.notFoundMessage ?? "Choose a valid requirement.";
    return fail("VALIDATION_FAILED", notFound, {
      fieldErrors: { id: [notFound] },
    });
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_PERIOD_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Choose an admission period.", {
      fieldErrors: {
        admissionPeriodId: ["Choose an admission period."],
      },
    });
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_PERIOD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid admission period.", {
      fieldErrors: {
        admissionPeriodId: ["Choose a valid admission period."],
      },
    });
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_PERIOD_ARCHIVED")) {
    return fail("CONFLICT", "Archived admission periods cannot be changed.");
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_COPY_SOURCE_NOT_FOUND")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose a source period with requirements.",
      {
        fieldErrors: {
          sourceAdmissionPeriodId: [
            "Choose a source period with requirements.",
          ],
        },
      },
    );
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_ALREADY_INITIALIZED")) {
    return fail(
      "CONFLICT",
      "This admission period already has active requirements.",
    );
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid tenant route."],
      },
    });
  }

  if (
    message.includes("ADMISSIONS_REQUIREMENTS_TENANT_SUSPENDED") ||
    message.includes("ADMISSIONS_REQUIREMENTS_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Admissions is not enabled for this tenant.",
    );
  }

  if (
    message.includes("ADMISSIONS_REQUIREMENTS_FORBIDDEN") ||
    message.includes("ADMISSIONS_REQUIREMENTS_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant admissions configuration requires a matching school tenant membership.",
    );
  }

  if (message.includes("ADMISSIONS_REQUIREMENTS_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The requirement was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "The requirement could not be saved.");
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): AdmissionsRequirementActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function parseCreateFormData(formData: FormData) {
  const kind = formData.get("kind");
  const base = {
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    admissionPeriodId: formData.get("admissionPeriodId"),
    kind,
    isRequired: formData.get("isRequired"),
    confirmation: formData.get("confirmation"),
  };

  if (kind === "field") {
    return createAdmissionsRequirementSchema.safeParse({
      ...base,
      fieldKey: formData.get("fieldKey"),
    });
  }

  return createAdmissionsRequirementSchema.safeParse({
    ...base,
    label: formData.get("label"),
    helperText: formData.get("helperText"),
  });
}

function parseUpdateFormData(formData: FormData) {
  return updateAdmissionsRequirementSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    admissionPeriodId: formData.get("admissionPeriodId"),
    id: formData.get("id"),
    label: formData.get("label"),
    helperText: formData.get("helperText"),
    isRequired: formData.get("isRequired"),
    confirmation: formData.get("confirmation"),
  });
}

function parseArchiveFormData(formData: FormData) {
  return archiveAdmissionsRequirementSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    admissionPeriodId: formData.get("admissionPeriodId"),
    id: formData.get("id"),
    confirmation: formData.get("confirmation"),
  });
}

function parseCopyFormData(formData: FormData) {
  return copyAdmissionsRequirementsSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    targetAdmissionPeriodId: formData.get("targetAdmissionPeriodId"),
    sourceAdmissionPeriodId: formData.get("sourceAdmissionPeriodId"),
    confirmation: formData.get("confirmation"),
  });
}

function parseInitializeFormData(formData: FormData) {
  return initializeAdmissionsRequirementsSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    admissionPeriodId: formData.get("admissionPeriodId"),
    sourceAdmissionPeriodId: formData.get("sourceAdmissionPeriodId"),
    mode: formData.get("mode"),
    confirmation: formData.get("confirmation"),
  });
}

export async function createAdmissionsRequirement(
  _previousState: AdmissionsRequirementActionState,
  formData: FormData,
): Promise<AdmissionsRequirementActionState> {
  const parsed = parseCreateFormData(formData);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const payload =
    parsed.data.kind === "field"
      ? { field_key: parsed.data.fieldKey, is_required: parsed.data.isRequired }
      : {
          label: parsed.data.label,
          helper_text: parsed.data.helperText,
          is_required: parsed.data.isRequired,
        };

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "create_admissions_requirement_row",
    {
      p_kind: parsed.data.kind,
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_admission_period_id: parsed.data.admissionPeriodId,
      p_payload: payload,
    },
  );

  if (error) {
    return mapAdmissionsRequirementRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The requirement could not be saved.");
  }

  revalidatePath(admissionsRequirementsPath(parsed.data.tenantSlug));
  revalidatePath(
    periodRequirementsPath(
      parsed.data.tenantSlug,
      parsed.data.admissionPeriodId,
    ),
  );
  revalidatePath(admissionsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Requirement added.");
}

export async function updateAdmissionsRequirement(
  _previousState: AdmissionsRequirementActionState,
  formData: FormData,
): Promise<AdmissionsRequirementActionState> {
  const parsed = parseUpdateFormData(formData);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "update_admissions_requirement_row",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_admission_period_id: parsed.data.admissionPeriodId,
      p_id: parsed.data.id,
      p_payload: {
        label: parsed.data.label,
        helper_text: parsed.data.helperText,
        is_required: parsed.data.isRequired,
      },
    },
  );

  if (error) {
    return mapAdmissionsRequirementRpcError(error.message, {
      notFoundMessage: "Choose a valid requirement to update.",
    });
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The requirement could not be saved.");
  }

  revalidatePath(admissionsRequirementsPath(parsed.data.tenantSlug));
  revalidatePath(
    periodRequirementsPath(
      parsed.data.tenantSlug,
      parsed.data.admissionPeriodId,
    ),
  );
  revalidatePath(admissionsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Requirement updated.");
}

export async function archiveAdmissionsRequirement(
  _previousState: AdmissionsRequirementActionState,
  formData: FormData,
): Promise<AdmissionsRequirementActionState> {
  const parsed = parseArchiveFormData(formData);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "archive_admissions_requirement_row",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_admission_period_id: parsed.data.admissionPeriodId,
      p_id: parsed.data.id,
    },
  );

  if (error) {
    return mapAdmissionsRequirementRpcError(error.message, {
      notFoundMessage: "Choose a valid requirement to archive.",
    });
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The requirement could not be archived.");
  }

  revalidatePath(admissionsRequirementsPath(parsed.data.tenantSlug));
  revalidatePath(
    periodRequirementsPath(
      parsed.data.tenantSlug,
      parsed.data.admissionPeriodId,
    ),
  );
  revalidatePath(admissionsPath(parsed.data.tenantSlug));

  return ok({ id: row.id }, "Requirement archived.");
}

export async function copyAdmissionsRequirements(
  _previousState: AdmissionsRequirementActionState,
  formData: FormData,
): Promise<AdmissionsRequirementActionState> {
  const parsed = parseCopyFormData(formData);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc(
    "copy_admissions_requirements_to_period",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_source_admission_period_id: parsed.data.sourceAdmissionPeriodId,
      p_target_admission_period_id: parsed.data.targetAdmissionPeriodId,
    },
  );

  if (error) {
    return mapAdmissionsRequirementRpcError(error.message);
  }

  revalidatePath(admissionsRequirementsPath(parsed.data.tenantSlug));
  revalidatePath(
    periodRequirementsPath(
      parsed.data.tenantSlug,
      parsed.data.targetAdmissionPeriodId,
    ),
  );
  revalidatePath(admissionsPath(parsed.data.tenantSlug));

  return ok(
    { id: parsed.data.targetAdmissionPeriodId },
    "Requirements copied into this period.",
  );
}

export async function initializeAdmissionsRequirements(
  _previousState: AdmissionsRequirementActionState,
  formData: FormData,
): Promise<AdmissionsRequirementActionState> {
  const parsed = parseInitializeFormData(formData);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc(
    "initialize_admissions_period_requirements",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_target_admission_period_id: parsed.data.admissionPeriodId,
      p_source_admission_period_id: parsed.data.sourceAdmissionPeriodId,
      p_mode: parsed.data.mode,
    },
  );

  if (error) {
    return mapAdmissionsRequirementRpcError(error.message);
  }

  revalidatePath(admissionsRequirementsPath(parsed.data.tenantSlug));
  revalidatePath(
    periodRequirementsPath(
      parsed.data.tenantSlug,
      parsed.data.admissionPeriodId,
    ),
  );
  revalidatePath(admissionsPath(parsed.data.tenantSlug));

  return ok(
    { id: parsed.data.admissionPeriodId },
    parsed.data.mode === "blank"
      ? "Requirements started blank for this period."
      : "Requirements initialized for this period.",
  );
}
