"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  archiveAdmissionPeriodSchema,
  createAdmissionPeriodSchema,
  deleteAdmissionPeriodSchema,
  updateAdmissionPeriodSchema,
} from "@/features/admissions/period-schemas";
import {
  admissionPeriodRemovalImpactTotal,
  fetchAdmissionPeriodRemovalImpact,
} from "@/features/admissions/period-removal-impact-query";

const PERMISSION_CODE = "admissions.periods.manage";
const MODULE_SLUG = "admissions";

type AdmissionPeriodActionData = { id: string };
export type AdmissionPeriodActionState =
  ActionResult<AdmissionPeriodActionData>;

type AdmissionPeriodRpcRow = { id: string };

function admissionsPath(tenantSlug: string) {
  return `/${tenantSlug}/admissions`;
}

function rpcRow(data: unknown): AdmissionPeriodRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as AdmissionPeriodRpcRow).id === "string") {
    return row as AdmissionPeriodRpcRow;
  }
  return null;
}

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
      "School tenant admission periods require a matching school tenant membership.",
    );
  }

  return permission;
}

function validationFailure(
  fieldErrors: Record<string, string[]>,
): AdmissionPeriodActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

function mapAdmissionPeriodRpcError(
  message: string,
): AdmissionPeriodActionState {
  if (message.includes("ADMISSION_PERIOD_DUPLICATE_SLUG")) {
    return fail("VALIDATION_FAILED", "This public-link slug is already used.", {
      fieldErrors: { slug: ["Use a different slug for this period."] },
    });
  }

  if (message.includes("ADMISSION_PERIOD_TITLE_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter a title for this period.", {
      fieldErrors: { title: ["Enter a title for this period."] },
    });
  }

  if (message.includes("ADMISSION_PERIOD_INVALID_SLUG")) {
    return fail("VALIDATION_FAILED", "Use a valid public-link slug.", {
      fieldErrors: {
        slug: ["Use lower-case letters, numbers, and single hyphens only."],
      },
    });
  }

  if (message.includes("ADMISSION_PERIOD_INVALID_DATES")) {
    return fail(
      "VALIDATION_FAILED",
      "Closing date must be after the opening date.",
      { fieldErrors: { closesAt: ["Closing date must be after opening."] } },
    );
  }

  if (message.includes("ADMISSION_PERIOD_INVALID_STATUS")) {
    return fail("VALIDATION_FAILED", "Choose a valid lifecycle status.", {
      fieldErrors: { status: ["Choose a valid lifecycle status."] },
    });
  }

  if (message.includes("ADMISSION_PERIOD_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid admission period.", {
      fieldErrors: { id: ["Choose a valid admission period."] },
    });
  }

  if (message.includes("ADMISSION_PERIOD_STALE")) {
    return fail(
      "CONFLICT",
      "This admission period changed. Refresh and try again.",
    );
  }

  if (message.includes("ADMISSION_PERIOD_ALREADY_ARCHIVED")) {
    return fail("CONFLICT", "This admission period is already archived.");
  }

  if (message.includes("ADMISSION_PERIOD_CONFIRMATION_MISMATCH")) {
    return fail(
      "VALIDATION_FAILED",
      "Type the period's exact title to confirm deletion.",
      {
        fieldErrors: {
          confirmationTitle: ["Type the period's exact title to confirm."],
        },
      },
    );
  }

  if (
    message.includes("ADMISSION_PERIOD_TENANT_SUSPENDED") ||
    message.includes("ADMISSION_PERIOD_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }

  if (message.includes("ADMISSION_PERIOD_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Admissions is not enabled for this tenant.",
    );
  }

  if (
    message.includes("ADMISSION_PERIOD_FORBIDDEN") ||
    message.includes("ADMISSION_PERIOD_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "School tenant admission periods require a matching school tenant membership.",
    );
  }

  if (message.includes("ADMISSION_PERIOD_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The period was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "The admission period could not be saved.");
}

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

export async function createAdmissionPeriod(
  _previousState: AdmissionPeriodActionState,
  formData: FormData,
): Promise<AdmissionPeriodActionState> {
  const parsed = createAdmissionPeriodSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    title: formValue(formData, "title"),
    slug: formValue(formData, "slug"),
    status: formValue(formData, "status"),
    opensAt: formValue(formData, "opensAt"),
    closesAt: formValue(formData, "closesAt"),
    confirmation: formValue(formData, "confirmation"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_admission_period", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      title: parsed.data.title,
      slug: parsed.data.slug,
      status: parsed.data.status,
      opens_at: parsed.data.opensAt,
      closes_at: parsed.data.closesAt,
    },
  });

  if (error) {
    return mapAdmissionPeriodRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The admission period could not be saved.");
  }

  revalidatePath(admissionsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Admission period created.");
}

export async function updateAdmissionPeriod(
  _previousState: AdmissionPeriodActionState,
  formData: FormData,
): Promise<AdmissionPeriodActionState> {
  const parsed = updateAdmissionPeriodSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    title: formValue(formData, "title"),
    slug: formValue(formData, "slug"),
    status: formValue(formData, "status"),
    opensAt: formValue(formData, "opensAt"),
    closesAt: formValue(formData, "closesAt"),
    confirmation: formValue(formData, "confirmation"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_admission_period", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      title: parsed.data.title,
      slug: parsed.data.slug,
      status: parsed.data.status,
      opens_at: parsed.data.opensAt,
      closes_at: parsed.data.closesAt,
    },
  });

  if (error) {
    return mapAdmissionPeriodRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The admission period could not be saved.");
  }

  revalidatePath(admissionsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Admission period updated.");
}

export async function archiveAdmissionPeriod(
  _previousState: AdmissionPeriodActionState,
  formData: FormData,
): Promise<AdmissionPeriodActionState> {
  const parsed = archiveAdmissionPeriodSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("archive_admission_period", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });

  if (error) {
    return mapAdmissionPeriodRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail(
      "INTERNAL_ERROR",
      "The admission period could not be archived.",
    );
  }

  revalidatePath(admissionsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Admission period archived.");
}

export async function deleteAdmissionPeriod(
  _previousState: AdmissionPeriodActionState,
  formData: FormData,
): Promise<AdmissionPeriodActionState> {
  const parsed = deleteAdmissionPeriodSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
    confirmationTitle: formValue(formData, "confirmationTitle"),
  });

  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const supabase = await createServerSupabaseClient();

  // Defense-in-depth on top of the RPC's own confirmation check: never trust
  // a client-supplied "impact was zero" signal alone. Re-check impact
  // server-side here so a tampered form (skipping confirmationTitle even
  // though the period has related records) fails with a clear validation
  // error instead of relying solely on the RPC's exception.
  let impact;
  try {
    impact = await fetchAdmissionPeriodRemovalImpact(
      supabase,
      parsed.data.tenantId,
      parsed.data.tenantSlug,
      parsed.data.id,
    );
  } catch {
    return fail(
      "INTERNAL_ERROR",
      "The related-record impact could not be checked. Try again.",
    );
  }
  if (
    admissionPeriodRemovalImpactTotal(impact) > 0 &&
    !parsed.data.confirmationTitle
  ) {
    return fail(
      "VALIDATION_FAILED",
      "Type the period's exact title to confirm deletion.",
      {
        fieldErrors: {
          confirmationTitle: ["Type the period's exact title to confirm."],
        },
      },
    );
  }

  const { data, error } = await supabase.rpc("delete_admission_period", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_confirmation_title: parsed.data.confirmationTitle,
  });

  if (error) {
    return mapAdmissionPeriodRpcError(error.message);
  }

  const row = rpcRow(data);
  if (!row) {
    return fail("INTERNAL_ERROR", "The admission period could not be deleted.");
  }

  revalidatePath(admissionsPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Admission period deleted.");
}
