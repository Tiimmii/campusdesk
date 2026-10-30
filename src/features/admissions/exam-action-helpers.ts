// Deliberately NOT a "use server" file, same reasoning as
// examinations/examination-action-helpers.ts: Next.js requires every export
// of a "use server" module to itself be an async Server Action, so the
// shared (non-async, or general-purpose) helpers exam-actions.ts and
// exam-package-actions.ts both need live here instead.
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, type ActionResult } from "@/lib/errors/action-result";

export const PERMISSION_CODE = "admissions.exam.manage";
export const MODULE_SLUG = "admissions";
const SECONDARY_MODULE_SLUG = "examinations";

export type AdmissionsExamActionData = { id: string };
export type AdmissionsExamActionState = ActionResult<AdmissionsExamActionData>;

type AdmissionsExamRpcRow = { id: string };

export function rpcRow(data: unknown): AdmissionsExamRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as AdmissionsExamRpcRow).id === "string") {
    return row as AdmissionsExamRpcRow;
  }
  return null;
}

export function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

// admissions.exam.manage's home module is "admissions" (matching every
// other admissions permission's audit-module resolution -
// resolve_admissions_exam_actor itself resolves module_id from
// 'admissions'), but every admissions exam RPC additionally requires the
// examinations module active. requirePermission only checks a single
// moduleSlug, so the second module is checked manually afterward - mirrors
// admissions/assessment-actions.ts and admissions/conversion-action.ts's
// established "primary module via requirePermission, secondary module via a
// manual activeModuleSlugs check" pattern exactly.
export async function authorizeMutation(tenantId: string) {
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
      "School tenant admissions exam configuration requires a matching school tenant membership.",
    );
  }

  if (!permission.data.activeModuleSlugs.includes(SECONDARY_MODULE_SLUG)) {
    return fail(
      "MODULE_DISABLED",
      "Both Admissions and Examinations must be active for this tenant.",
    );
  }

  return permission;
}

export function validationFailure(
  fieldErrors: Record<string, string[]>,
): AdmissionsExamActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

// The write RPCs raise stable ADMISSIONS_EXAM_*-prefixed exception codes -
// map each back to the ActionResult shape the UI handles, mirroring
// examinations/examination-action-helpers.ts's mapExaminationRpcError
// pattern but scoped to this domain's codes (see 000091's exception list).
// `noun` lets one bucket serve "exam", "exam question", "exam package", and
// "package item" callers without four near-duplicate mappers.
export function mapAdmissionsExamRpcError(
  message: string,
  noun: string,
): ActionResult<never> {
  if (message.includes("TITLE_REQUIRED")) {
    return fail("VALIDATION_FAILED", `Enter a title for this ${noun}.`, {
      fieldErrors: { title: [`Enter a title for this ${noun}.`] },
    });
  }
  if (message.includes("INVALID_DURATION")) {
    return fail("VALIDATION_FAILED", "Enter a valid duration.", {
      fieldErrors: { durationMinutes: ["Enter a valid duration."] },
    });
  }
  if (message.includes("INVALID_STATUS")) {
    return fail("VALIDATION_FAILED", "Choose a valid status.");
  }
  if (message.includes("SCHEDULE_REQUIRED")) {
    return fail(
      "VALIDATION_FAILED",
      "A scheduled exam needs both an opens and closes date.",
      {
        fieldErrors: {
          scheduledOpensAt: [
            "A scheduled exam needs both an opens and closes date.",
          ],
        },
      },
    );
  }
  if (message.includes("INVALID_SCHEDULE_WINDOW")) {
    return fail(
      "VALIDATION_FAILED",
      "The closing date must be on or after the opening date.",
      {
        fieldErrors: {
          scheduledClosesAt: [
            "The closing date must be on or after the opening date.",
          ],
        },
      },
    );
  }
  if (message.includes("INVALID_PASSING_SCORE")) {
    return fail("VALIDATION_FAILED", "Enter a valid passing score.", {
      fieldErrors: { passingScore: ["Enter a valid passing score."] },
    });
  }
  if (message.includes("INVALID_QUESTION_PICK_COUNT")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a valid number of questions per participant.",
      {
        fieldErrors: {
          questionPickCount: [
            "Enter a valid number of questions per participant.",
          ],
        },
      },
    );
  }
  if (message.includes("QUESTIONS_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Select at least one question.");
  }
  if (message.includes("QUESTION_POINTS_REQUIRED")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter the points this question is worth.",
      {
        fieldErrors: {
          pointsOverride: ["Enter the points this question is worth."],
        },
      },
    );
  }
  if (message.includes("QUESTION_INVALID_POINTS")) {
    return fail("VALIDATION_FAILED", "Enter a valid point value.", {
      fieldErrors: { pointsOverride: ["Enter a valid point value."] },
    });
  }
  if (message.includes("QUESTION_SEQUENCE_TAKEN")) {
    return fail(
      "VALIDATION_FAILED",
      "Another question already uses that position.",
    );
  }
  if (message.includes("QUESTION_DUPLICATE")) {
    return fail(
      "VALIDATION_FAILED",
      "This question is already part of the exam.",
    );
  }
  if (message.includes("QUESTION_BANK_NOT_ACTIVE")) {
    return fail(
      "VALIDATION_FAILED",
      "This question's bank has been archived and can't be attached.",
    );
  }
  if (message.includes("QUESTION_NOT_ACTIVE")) {
    return fail(
      "VALIDATION_FAILED",
      "This question has been archived and can't be attached.",
    );
  }
  if (message.includes("PACKAGE_INVALID_PERIOD")) {
    return fail("VALIDATION_FAILED", "Choose a valid admission period.", {
      fieldErrors: {
        admissionPeriodId: ["Choose a valid admission period."],
      },
    });
  }
  if (message.includes("PACKAGE_ITEMS_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Select at least one exam.");
  }
  if (message.includes("PACKAGE_ITEM_SEQUENCE_TAKEN")) {
    return fail(
      "VALIDATION_FAILED",
      "Another item already uses that position.",
    );
  }
  if (message.includes("PACKAGE_ITEM_DUPLICATE")) {
    return fail(
      "VALIDATION_FAILED",
      "This exam is already part of the package.",
    );
  }
  if (message.includes("PACKAGE_PROSPECTS_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Select at least one prospect.");
  }
  if (message.includes("PACKAGE_HAS_NO_EXAMS")) {
    return fail(
      "VALIDATION_FAILED",
      "This package has no exams to assign yet.",
    );
  }
  if (message.includes("ACCESS_CODE_GENERATION_FAILED")) {
    return fail(
      "INTERNAL_ERROR",
      "Some access codes could not be generated. Try again.",
    );
  }
  if (message.includes("ACCESS_CODE_INVALID")) {
    return fail("VALIDATION_FAILED", "That code or PIN is not valid.", {
      fieldErrors: { code: ["Check the code and PIN and try again."] },
    });
  }
  if (message.includes("ACCESS_CODE_LOCKED")) {
    return fail(
      "FORBIDDEN",
      "Too many incorrect attempts. Try again in a few minutes.",
    );
  }
  // 000092 (Phase 2, delivery) - participant-facing session codes, reached
  // via exam-session-actions.ts (redeem/save/heartbeat/submit/exit), not
  // just the officer-driven mutations above.
  if (message.includes("SESSION_NOT_FOUND")) {
    return fail("FORBIDDEN", "Your assessment session could not be found.");
  }
  if (message.includes("SESSION_ALREADY_SUBMITTED")) {
    return fail("CONFLICT", "This assessment has already been submitted.");
  }
  if (message.includes("SESSION_WINDOW_CLOSED")) {
    return fail(
      "FORBIDDEN",
      "This assessment is not open right now. Check the scheduled window.",
    );
  }
  if (message.includes("SESSION_NOT_AVAILABLE")) {
    return fail("FORBIDDEN", "This assessment is not currently available.");
  }
  if (message.includes("SESSION_TIME_EXPIRED")) {
    return fail("CONFLICT", "Time is up for this assessment.");
  }
  if (message.includes("SESSION_NOT_IN_PROGRESS")) {
    return fail(
      "CONFLICT",
      "This assessment session is no longer in progress.",
    );
  }
  if (message.includes("SESSION_NOT_SUBMITTED")) {
    return fail(
      "CONFLICT",
      "This submission hasn't been turned in yet, so it can't be graded.",
    );
  }
  if (message.includes("SESSION_RETAKE_ALREADY_GRANTED")) {
    return fail(
      "CONFLICT",
      "A retake has already been granted for this session.",
    );
  }
  if (message.includes("SESSION_RETAKE_NOT_SUBMITTED")) {
    return fail(
      "CONFLICT",
      "Only a submitted session can be granted a retake.",
    );
  }
  // 000094 (Phase 3, grading + results) - grading a submission, the
  // per-package results grid, and the eligibility bulk-action.
  if (message.includes("ADMISSIONS_EXAM_ANSWER_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid answer to grade.");
  }
  if (message.includes("ADMISSIONS_EXAM_SCORE_OUT_OF_RANGE")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a score between 0 and this question's maximum.",
      {
        fieldErrors: {
          score: ["Enter a score between 0 and this question's maximum."],
        },
      },
    );
  }
  if (message.includes("ADMISSIONS_EXAM_PACKAGE_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid exam package.");
  }
  if (message.includes("ADMISSIONS_PROSPECT_INVALID_ELIGIBILITY_STATUS")) {
    return fail("VALIDATION_FAILED", "Choose a valid eligibility status.");
  }
  if (message.includes("ADMISSIONS_PROSPECT_IDS_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Select at least one prospect.");
  }
  if (message.includes("NOT_EDITABLE")) {
    return fail(
      "CONFLICT",
      `This ${noun}'s questions can no longer be edited.`,
    );
  }
  if (message.includes("TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.");
  }
  if (
    message.includes("TENANT_SUSPENDED") ||
    message.includes("TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (message.includes("AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      `This ${noun} was not saved because the audit module could not be resolved.`,
    );
  }
  if (message.includes("PROFILE_REQUIRED")) {
    return fail(
      "FORBIDDEN",
      "School tenant admissions exam configuration requires a matching school tenant membership.",
    );
  }
  if (message.includes("NOT_FOUND")) {
    return fail("VALIDATION_FAILED", `Choose a valid ${noun}.`);
  }
  if (message.includes("STALE")) {
    return fail("CONFLICT", `This ${noun} changed. Refresh and try again.`);
  }
  if (message.includes("ALREADY_ARCHIVED")) {
    return fail("CONFLICT", `This ${noun} is already archived.`);
  }
  if (message.includes("FORBIDDEN") || message.includes("MODULE_DISABLED")) {
    return fail(
      "FORBIDDEN",
      "You do not have permission for this action within your assigned scope.",
    );
  }
  return fail("INTERNAL_ERROR", `This ${noun} could not be saved.`);
}
