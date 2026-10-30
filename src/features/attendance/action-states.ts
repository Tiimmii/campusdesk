import { ok } from "@/lib/errors/action-result";
import type { RecordAttendanceActionState } from "@/features/attendance/actions";
import type {
  RegisterAttendanceDeviceActionState,
  RevokeAttendanceDeviceActionState,
} from "@/features/attendance/device-actions";
import type {
  EnrollStudentFingerprintActionState,
  RevokeStudentFingerprintEnrollmentActionState,
} from "@/features/attendance/fingerprint-enrollment-actions";
import type {
  SetAttendanceNotificationSettingsActionState,
  SetAttendanceParentVisibilitySettingActionState,
} from "@/features/attendance/notification-settings-actions";

export const initialRecordAttendanceState: RecordAttendanceActionState = ok({
  attendanceSessionId: "",
  recordedCount: 0,
});

export const initialRegisterAttendanceDeviceState: RegisterAttendanceDeviceActionState =
  ok({ deviceId: "", deviceKey: "" });

export const initialRevokeAttendanceDeviceState: RevokeAttendanceDeviceActionState =
  ok({ deviceId: "", status: "" });

export const initialEnrollStudentFingerprintState: EnrollStudentFingerprintActionState =
  ok({ studentId: "", enrolledAt: "" });

export const initialRevokeStudentFingerprintEnrollmentState: RevokeStudentFingerprintEnrollmentActionState =
  ok({ studentId: "", deleted: false });

export const initialSetAttendanceNotificationSettingsState: SetAttendanceNotificationSettingsActionState =
  ok({ absenceThresholdCount: 3, absenceThresholdWindowDays: 30 });

export const initialSetAttendanceParentVisibilitySettingState: SetAttendanceParentVisibilitySettingActionState =
  ok({ enabled: false });
