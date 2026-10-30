// Deliberately NOT a "use server" file: shared (non-async, or general-
// purpose) helpers actions.ts needs - formValue, mapAttendanceRpcError -
// live here instead, matching examinations' own examination-action-
// helpers.ts split (Next.js requires every export of a "use server" module
// to itself be an async Server Action). authorizeMutation is async but is
// kept alongside them since it's part of the same shared surface.
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, type ActionResult } from "@/lib/errors/action-result";

export const MODULE_SLUG = "attendance";

export function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

export async function authorizeMutation(
  tenantId: string,
  permissionCode: string,
) {
  const permission = await requirePermission({
    tenantId,
    permissionCode,
    moduleSlug: MODULE_SLUG,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant attendance recording requires a matching school tenant membership.",
    );
  }

  return permission;
}

export function validationFailure(
  fieldErrors: Record<string, string[]>,
): ActionResult<never> {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

export function mapAttendanceRpcError(message: string): ActionResult<never> {
  if (message.includes("ATTENDANCE_INVALID_SUBJECT")) {
    return fail("VALIDATION_FAILED", "Choose a valid subject.", {
      fieldErrors: { subjectId: ["Choose a valid subject."] },
    });
  }
  if (message.includes("ATTENDANCE_INVALID_ACADEMIC_LEVEL")) {
    return fail("VALIDATION_FAILED", "Choose a valid academic level.", {
      fieldErrors: { academicLevelId: ["Choose a valid academic level."] },
    });
  }
  if (message.includes("ATTENDANCE_INVALID_DEPARTMENT")) {
    return fail("VALIDATION_FAILED", "Choose a valid department.", {
      fieldErrors: { departmentId: ["Choose a valid department."] },
    });
  }
  if (message.includes("ATTENDANCE_SESSION_DATE_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Choose a date.", {
      fieldErrors: { sessionDate: ["Choose a date."] },
    });
  }
  if (message.includes("ATTENDANCE_ENTRIES_REQUIRED")) {
    return fail(
      "VALIDATION_FAILED",
      "Mark at least one student before saving.",
    );
  }
  if (
    message.includes("ATTENDANCE_INVALID_ENTRY_STUDENT") ||
    message.includes("ATTENDANCE_INVALID_ENTRY_STATUS")
  ) {
    return fail(
      "VALIDATION_FAILED",
      "Something about this submission wasn't valid - refresh and try again.",
    );
  }
  if (message.includes("ATTENDANCE_STUDENT_NOT_IN_ROSTER")) {
    return fail(
      "VALIDATION_FAILED",
      "One of these students isn't expected in this class - refresh and try again.",
    );
  }
  if (message.includes("ATTENDANCE_SESSION_DATE_IN_FUTURE")) {
    return fail(
      "VALIDATION_FAILED",
      "You can't record attendance for a date that hasn't happened yet.",
      { fieldErrors: { sessionDate: ["Choose today or an earlier date."] } },
    );
  }
  if (message.includes("ATTENDANCE_QR_TOKEN_INVALID")) {
    return fail(
      "VALIDATION_FAILED",
      "This QR code isn't recognized - try again or ask for a new card.",
    );
  }
  if (message.includes("ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER")) {
    return fail(
      "VALIDATION_FAILED",
      "This student isn't expected in this class - check the slot and try again.",
    );
  }
  if (message.includes("ATTENDANCE_DEVICE_LABEL_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Give this device a label.", {
      fieldErrors: { label: ["Give this device a label."] },
    });
  }
  if (message.includes("ATTENDANCE_DEVICE_NOT_FOUND")) {
    return fail("NOT_FOUND", "This device could not be found.");
  }
  if (message.includes("ATTENDANCE_FINGERPRINT_CONSENT_REQUIRED")) {
    return fail(
      "VALIDATION_FAILED",
      "Consent must be confirmed before a fingerprint can be enrolled.",
    );
  }
  if (message.includes("ATTENDANCE_FINGERPRINT_ALREADY_ENROLLED")) {
    return fail(
      "VALIDATION_FAILED",
      "This student already has an enrolled fingerprint - remove it first to enroll a new one.",
    );
  }
  if (message.includes("ATTENDANCE_FINGERPRINT_NOT_ENROLLED")) {
    return fail(
      "NOT_FOUND",
      "This student has no enrolled fingerprint to remove.",
    );
  }
  if (message.includes("ATTENDANCE_FINGERPRINT_CAPTURE_REQUIRED")) {
    return fail("VALIDATION_FAILED", "A fingerprint capture is required.");
  }
  if (message.includes("ATTENDANCE_FINGERPRINT_KEY_NOT_CONFIGURED")) {
    return fail(
      "INTERNAL_ERROR",
      "Fingerprint enrollment is not available right now.",
    );
  }
  if (message.includes("ATTENDANCE_STUDENT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This student could not be found.");
  }
  if (message.includes("ATTENDANCE_NOTIFICATION_INVALID_THRESHOLD")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a whole number greater than zero for the absence count.",
      {
        fieldErrors: {
          absenceThresholdCount: ["Enter a whole number greater than zero."],
        },
      },
    );
  }
  if (message.includes("ATTENDANCE_NOTIFICATION_INVALID_WINDOW")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a whole number greater than zero for the day window.",
      {
        fieldErrors: {
          absenceThresholdWindowDays: [
            "Enter a whole number greater than zero.",
          ],
        },
      },
    );
  }
  if (message.includes("ATTENDANCE_VISIBILITY_INVALID_ENABLED")) {
    return fail("VALIDATION_FAILED", "Choose on or off.", {
      fieldErrors: { enabled: ["Choose on or off."] },
    });
  }
  if (message.includes("ATTENDANCE_REPORT_INVALID_DATE_RANGE")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose a start date on or before the end date.",
      { fieldErrors: { toDate: ["Must be on or after the start date."] } },
    );
  }
  if (message.includes("ATTENDANCE_REPORT_INVALID_ACADEMIC_LEVEL")) {
    return fail("VALIDATION_FAILED", "Choose a valid academic level.", {
      fieldErrors: { academicLevelId: ["Choose a valid academic level."] },
    });
  }
  if (message.includes("ATTENDANCE_REPORT_INVALID_DEPARTMENT")) {
    return fail("VALIDATION_FAILED", "Choose a valid department.", {
      fieldErrors: { departmentId: ["Choose a valid department."] },
    });
  }
  if (message.includes("ATTENDANCE_TENANT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This workspace could not be found.");
  }
  if (message.includes("ATTENDANCE_TENANT_SUSPENDED")) {
    return fail("TENANT_SUSPENDED", "This school workspace is suspended.");
  }
  if (message.includes("ATTENDANCE_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("ATTENDANCE_MODULE_DISABLED")) {
    return fail(
      "MODULE_DISABLED",
      "Attendance is not enabled for this tenant.",
    );
  }
  if (
    message.includes("ATTENDANCE_FORBIDDEN") ||
    message.includes("ATTENDANCE_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "You do not have permission for this class within your assigned scope.",
    );
  }
  return fail("INTERNAL_ERROR", "This could not be saved.");
}
