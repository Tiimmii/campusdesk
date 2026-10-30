"use server";

import { revalidatePath } from "next/cache";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import {
  authorizeMutation,
  formValue,
  mapAttendanceRpcError,
} from "@/features/attendance/attendance-action-helpers";
import {
  registerAttendanceDeviceSchema,
  revokeAttendanceDeviceSchema,
} from "@/features/attendance/schemas";

function attendancePath(tenantSlug: string) {
  return `/${tenantSlug}/attendance`;
}

export type RegisterAttendanceDeviceActionData = {
  deviceId: string;
  deviceKey: string;
};
export type RegisterAttendanceDeviceActionState =
  ActionResult<RegisterAttendanceDeviceActionData>;

type RegisterDeviceRpcRow = { device_id: string; device_key: string };

function registerDeviceRpcRow(data: unknown): RegisterDeviceRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as RegisterDeviceRpcRow).device_id === "string" &&
    typeof (row as RegisterDeviceRpcRow).device_key === "string"
  ) {
    return row as RegisterDeviceRpcRow;
  }
  return null;
}

// Task 4, Subtask 4.1 - the one-time device_key is returned in state.data
// on success (Scope Decision 4's own "shown once, never recoverable"
// shape) - the caller's own dialog is responsible for showing it exactly
// once and never re-fetching it (there is nowhere to re-fetch it FROM;
// only secret_hash is ever persisted).
export async function registerAttendanceDevice(
  _previousState: RegisterAttendanceDeviceActionState,
  formData: FormData,
): Promise<RegisterAttendanceDeviceActionState> {
  const parsed = registerAttendanceDeviceSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    label: formValue(formData, "label"),
    subjectId: formValue(formData, "subjectId"),
    academicLevelId: formValue(formData, "academicLevelId"),
    departmentId: formValue(formData, "departmentId") || null,
  });
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
      fieldErrors,
    });
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("register_attendance_device", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_label: parsed.data.label,
    p_subject_id: parsed.data.subjectId,
    p_academic_level_id: parsed.data.academicLevelId,
    p_department_id: parsed.data.departmentId,
  });

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = registerDeviceRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  return ok(
    { deviceId: row.device_id, deviceKey: row.device_key },
    "Device connected.",
  );
}

export type RevokeAttendanceDeviceActionData = {
  deviceId: string;
  status: string;
};
export type RevokeAttendanceDeviceActionState =
  ActionResult<RevokeAttendanceDeviceActionData>;

type RevokeDeviceRpcRow = { device_id: string; status: string };

function revokeDeviceRpcRow(data: unknown): RevokeDeviceRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as RevokeDeviceRpcRow).device_id === "string" &&
    typeof (row as RevokeDeviceRpcRow).status === "string"
  ) {
    return row as RevokeDeviceRpcRow;
  }
  return null;
}

export async function revokeAttendanceDevice(
  _previousState: RevokeAttendanceDeviceActionState,
  formData: FormData,
): Promise<RevokeAttendanceDeviceActionState> {
  const parsed = revokeAttendanceDeviceSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    deviceId: formValue(formData, "deviceId"),
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid device.");
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("revoke_attendance_device", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_device_id: parsed.data.deviceId,
  });

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = revokeDeviceRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(attendancePath(parsed.data.tenantSlug));

  return ok(
    { deviceId: row.device_id, status: row.status },
    "Device revoked. It can no longer record attendance.",
  );
}
