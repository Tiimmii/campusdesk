import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

// Shared by the picker (Subtask 3.5) and the roster load (Subtask 3.4) -
// subjectId required, departmentId optional (Scope Decision 2's own "null
// = no further narrowing" semantics). academicLevelId is nullable as of
// Story 3.6 (student-subject enrollment) - a cross-level enrollment-backed
// subject has no single level to pick; the RPC itself enforces that null
// is only valid when the chosen subject actually has enrollment data, so
// this schema just needs to stop rejecting null outright.
export const attendanceSlotFields = {
  subjectId: z.uuid("Choose a subject."),
  academicLevelId: z.uuid("Choose an academic level.").nullable(),
  departmentId: z.uuid().nullable(),
  sessionDate: z.iso.date("Choose a date."),
};

export const loadAttendanceSessionSchema = z.object({
  ...tenantFields,
  ...attendanceSlotFields,
});

export const recordAttendanceSchema = z
  .object({
    ...tenantFields,
    ...attendanceSlotFields,
    entries: z
      .array(
        z.object({
          studentId: z.uuid(),
          status: z.enum(["present", "absent", "late"]),
        }),
      )
      .min(1, "Mark at least one student before saving."),
  })
  .strict();

// Task 3, Subtask 3.3 - called once per successful camera decode, not via a
// form submit, so this takes a plain object rather than FormData.
export const recordQrAttendanceSchema = z
  .object({
    ...tenantFields,
    ...attendanceSlotFields,
    // Real tokens are a fixed 48-hex-char string (000169's
    // encode(gen_random_bytes(24), 'hex')); 128 gives slack without
    // leaving this uncapped for a caller bypassing the camera UI.
    qrToken: z
      .string()
      .trim()
      .min(1, "A QR code is required.")
      .max(128, "That QR code isn't valid."),
  })
  .strict();

// S17-4 (Story 13.4) - capture format is deliberately unconstrained
// beyond a sane length cap (Scope Decision 5 - no real vendor SDK output
// format has been decided yet; today it's a dev-only simulated value).
export const recordFingerprintAttendanceSchema = z
  .object({
    ...tenantFields,
    ...attendanceSlotFields,
    capture: z
      .string()
      .trim()
      .min(1, "A fingerprint capture is required.")
      .max(2048, "That capture value isn't valid."),
  })
  .strict();

export const enrollStudentFingerprintSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
    consentConfirmed: z.boolean(),
    capture: z
      .string()
      .trim()
      .min(1, "A fingerprint capture is required.")
      .max(2048, "That capture value isn't valid."),
  })
  .strict();

export const revokeStudentFingerprintEnrollmentSchema = z
  .object({
    ...tenantFields,
    studentId: z.uuid("Choose a valid student."),
  })
  .strict();

// S17-3 (Story 13.3) - device management. departmentId nullable (Scope
// Decision 2's own "null = no further narrowing" semantics, same as
// attendanceSlotFields), but no sessionDate - a device's slot is bound
// once at registration, not picked per scan.
export const registerAttendanceDeviceSchema = z
  .object({
    ...tenantFields,
    label: z.string().trim().min(1, "Give this device a label.").max(120),
    subjectId: z.uuid("Choose a subject."),
    academicLevelId: z.uuid("Choose an academic level."),
    departmentId: z.uuid().nullable(),
  })
  .strict();

export const revokeAttendanceDeviceSchema = z
  .object({
    ...tenantFields,
    deviceId: z.uuid("Choose a valid device."),
  })
  .strict();

// S17-5 (Story 13.5) - reporting. academicLevelId/departmentId are
// OPTIONAL further narrowing here (unlike attendanceSlotFields' own
// required academicLevelId) - null means "every class"/"every
// department", matching the RPCs' own null-is-no-narrowing semantics.
const attendanceReportRangeFields = {
  fromDate: z.iso.date("Choose a start date."),
  toDate: z.iso.date("Choose an end date."),
  academicLevelId: z.uuid().nullable(),
  departmentId: z.uuid().nullable(),
};

export const getAttendanceDashboardSummarySchema = z
  .object({
    ...tenantFields,
    ...attendanceReportRangeFields,
  })
  .strict();

export const listStudentAttendanceSummarySchema = z
  .object({
    ...tenantFields,
    ...attendanceReportRangeFields,
    search: z.string().trim().max(120).optional(),
  })
  .strict();

// S17-6 (Story 13.6) - notification settings.
export const getAttendanceNotificationSettingsSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

export const setAttendanceNotificationSettingsSchema = z
  .object({
    ...tenantFields,
    absenceThresholdCount: z.coerce
      .number()
      .int()
      .positive("Enter a whole number greater than zero."),
    absenceThresholdWindowDays: z.coerce
      .number()
      .int()
      .positive("Enter a whole number greater than zero."),
  })
  .strict();

// S17-7 (Story 13.7) - parent attendance visibility.
export const getAttendanceParentVisibilitySettingSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

export const setAttendanceParentVisibilitySettingSchema = z
  .object({
    ...tenantFields,
    enabled: z.boolean(),
  })
  .strict();

const ownAttendanceRangeFields = {
  fromDate: z.iso.date("Choose a start date."),
  toDate: z.iso.date("Choose an end date."),
};

export const getOwnLinkedStudentsAttendanceSummarySchema = z
  .object({
    ...tenantFields,
    ...ownAttendanceRangeFields,
  })
  .strict();

export const getOwnLinkedStudentAttendanceLogSchema = z
  .object({
    ...tenantFields,
    ...ownAttendanceRangeFields,
    studentId: z.uuid("Choose a valid student."),
  })
  .strict();
