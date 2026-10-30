"use server";

import { revalidatePath } from "next/cache";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { attachDebugDetail, fail, ok } from "@/lib/errors/action-result";
import {
  authorizeMutation,
  formValue,
  mapAdmissionsExamRpcError,
  rpcRow,
  validationFailure,
  type AdmissionsExamActionState,
} from "@/features/admissions/exam-action-helpers";
import {
  addAdmissionsExamsToPackageSchema,
  archiveAdmissionsExamPackageSchema,
  createAdmissionsExamPackageSchema,
  removeAdmissionsExamFromPackageSchema,
  updateAdmissionsExamPackageSchema,
} from "@/features/admissions/exam-package-schemas";

function examPackagesPath(tenantSlug: string) {
  return `/${tenantSlug}/admissions/exam-packages`;
}

export async function createAdmissionsExamPackage(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = createAdmissionsExamPackageSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    title: formValue(formData, "title"),
    admissionPeriodId: formValue(formData, "admissionPeriodId"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("create_admissions_exam_package", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_payload: {
      title: parsed.data.title,
      admission_period_id: parsed.data.admissionPeriodId ?? null,
    },
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam package"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The exam package could not be saved.");

  revalidatePath(examPackagesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam package created.");
}

export async function updateAdmissionsExamPackage(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = updateAdmissionsExamPackageSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    title: formValue(formData, "title"),
    admissionPeriodId: formValue(formData, "admissionPeriodId"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_admissions_exam_package", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_id: parsed.data.id,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_payload: {
      title: parsed.data.title,
      admission_period_id: parsed.data.admissionPeriodId ?? null,
    },
  });
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam package"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The exam package could not be saved.");

  revalidatePath(examPackagesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam package updated.");
}

export async function archiveAdmissionsExamPackage(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = archiveAdmissionsExamPackageSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
    expectedUpdatedAt: formValue(formData, "expectedUpdatedAt"),
    confirmation: formValue(formData, "confirmation"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "archive_admissions_exam_package",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: parsed.data.id,
      p_expected_updated_at: parsed.data.expectedUpdatedAt,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "exam package"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row)
    return fail("INTERNAL_ERROR", "The exam package could not be archived.");

  revalidatePath(examPackagesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam package archived.");
}

export async function addAdmissionsExamsToPackage(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const examIdsRaw = formValue(formData, "admissionsExamIdsJson");
  let admissionsExamIds: unknown;
  try {
    admissionsExamIds =
      typeof examIdsRaw === "string" ? JSON.parse(examIdsRaw) : [];
  } catch {
    return validationFailure({
      admissionsExamIds: [
        "Selection data was corrupted. Reselect and try again.",
      ],
    });
  }

  const parsed = addAdmissionsExamsToPackageSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    packageId: formValue(formData, "packageId"),
    admissionsExamIds,
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "add_admissions_exams_to_package",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_payload: {
        package_id: parsed.data.packageId,
        admissions_exam_ids: parsed.data.admissionsExamIds,
      },
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "package item"),
      error.message,
    );

  const rows = Array.isArray(data) ? data : [];
  const row = rpcRow(rows);
  if (!row) return fail("INTERNAL_ERROR", "The exams could not be attached.");

  revalidatePath(examPackagesPath(parsed.data.tenantSlug));
  return ok(
    { id: row.id },
    `${rows.length} exam${rows.length === 1 ? "" : "s"} added.`,
  );
}

export async function removeAdmissionsExamFromPackage(
  _previousState: AdmissionsExamActionState,
  formData: FormData,
): Promise<AdmissionsExamActionState> {
  const parsed = removeAdmissionsExamFromPackageSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    id: formValue(formData, "id"),
  });
  if (!parsed.success)
    return validationFailure(parsed.error.flatten().fieldErrors);

  const permission = await authorizeMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "remove_admissions_exam_from_package",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_id: parsed.data.id,
    },
  );
  if (error)
    return attachDebugDetail(
      mapAdmissionsExamRpcError(error.message, "package item"),
      error.message,
    );

  const row = rpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "The exam could not be removed.");

  revalidatePath(examPackagesPath(parsed.data.tenantSlug));
  return ok({ id: row.id }, "Exam removed from package.");
}
