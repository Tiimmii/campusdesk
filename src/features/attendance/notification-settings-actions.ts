"use server";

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
  validationFailure,
} from "@/features/attendance/attendance-action-helpers";
import {
  getAttendanceNotificationSettingsSchema,
  getAttendanceParentVisibilitySettingSchema,
  setAttendanceNotificationSettingsSchema,
  setAttendanceParentVisibilitySettingSchema,
} from "@/features/attendance/schemas";

export type AttendanceNotificationSettings = {
  absenceThresholdCount: number;
  absenceThresholdWindowDays: number;
};

type SettingsRawRow = {
  absence_threshold_count: number;
  absence_threshold_window_days: number;
};

export type GetAttendanceNotificationSettingsInput = {
  tenantId: string;
  tenantSlug: string;
};

// get_attendance_notification_settings is a plain `returns table(...)`
// RPC with integer columns - these arrive as real JS numbers over
// PostgREST (unlike a `numeric` column, integers are not stringified),
// so no coercion is needed here.
export async function getAttendanceNotificationSettings(
  input: GetAttendanceNotificationSettingsInput,
): Promise<ActionResult<AttendanceNotificationSettings>> {
  const parsed = getAttendanceNotificationSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_attendance_notification_settings",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | SettingsRawRow
    | undefined;
  // Code review fix: validationFailure({}) returns an EMPTY fieldErrors
  // object, which is truthy in JS - every caller's own "show an error"
  // check (`!error.fieldErrors`) was therefore skipped, making this a
  // fully silent failure (no banner, no toast). An RPC that succeeded but
  // returned no row is an internal/unexpected condition, not a field
  // validation issue - matches every sibling Server Action's own
  // established `fail("INTERNAL_ERROR", ...)` pattern for this exact case.
  if (!row) return fail("INTERNAL_ERROR", "This could not be loaded.");

  return ok({
    absenceThresholdCount: row.absence_threshold_count,
    absenceThresholdWindowDays: row.absence_threshold_window_days,
  });
}

export type SetAttendanceNotificationSettingsActionState =
  ActionResult<AttendanceNotificationSettings>;

// A write action, so this follows this codebase's own established
// FormData/useActionState convention for mutations (not
// getAttendanceNotificationSettings' plain-object read shape above,
// which is only ever called server-side from the settings page itself).
export async function setAttendanceNotificationSettings(
  _previousState: SetAttendanceNotificationSettingsActionState,
  formData: FormData,
): Promise<SetAttendanceNotificationSettingsActionState> {
  const parsed = setAttendanceNotificationSettingsSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    absenceThresholdCount: formValue(formData, "absenceThresholdCount"),
    absenceThresholdWindowDays: formValue(
      formData,
      "absenceThresholdWindowDays",
    ),
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "set_attendance_notification_settings",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_absence_threshold_count: parsed.data.absenceThresholdCount,
      p_absence_threshold_window_days: parsed.data.absenceThresholdWindowDays,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | SettingsRawRow
    | undefined;
  // Code review fix: see the identical fix/comment in
  // getAttendanceNotificationSettings above - validationFailure({}) was a
  // fully silent failure here too.
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  return ok(
    {
      absenceThresholdCount: row.absence_threshold_count,
      absenceThresholdWindowDays: row.absence_threshold_window_days,
    },
    "Notification settings saved.",
  );
}

// S17-7 (Story 13.7) - parent attendance visibility toggle. A separate RPC
// pair from the notification settings above (Scope Decision 9) - two
// distinct settings concerns, called independently, sharing this one file
// and the same settings page/form.

export type AttendanceParentVisibilitySetting = {
  enabled: boolean;
};

type ParentVisibilityRawRow = {
  enabled: boolean;
};

export type GetAttendanceParentVisibilitySettingInput = {
  tenantId: string;
  tenantSlug: string;
};

export async function getAttendanceParentVisibilitySetting(
  input: GetAttendanceParentVisibilitySettingInput,
): Promise<ActionResult<AttendanceParentVisibilitySetting>> {
  const parsed = getAttendanceParentVisibilitySettingSchema.safeParse(input);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_attendance_parent_visibility_setting",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | ParentVisibilityRawRow
    | undefined;
  if (!row) return fail("INTERNAL_ERROR", "This could not be loaded.");

  return ok({ enabled: row.enabled });
}

export type SetAttendanceParentVisibilitySettingActionState =
  ActionResult<AttendanceParentVisibilitySetting>;

export async function setAttendanceParentVisibilitySetting(
  _previousState: SetAttendanceParentVisibilitySettingActionState,
  formData: FormData,
): Promise<SetAttendanceParentVisibilitySettingActionState> {
  const parsed = setAttendanceParentVisibilitySettingSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    enabled: formValue(formData, "enabled") === "on",
  });
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.manage",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "set_attendance_parent_visibility_setting",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_enabled: parsed.data.enabled,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | ParentVisibilityRawRow
    | undefined;
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  return ok(
    { enabled: row.enabled },
    row.enabled
      ? "Parents can now view their child's attendance."
      : "Parent attendance visibility turned off.",
  );
}
