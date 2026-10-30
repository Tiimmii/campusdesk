// Deliberately NOT a "use server" file: Next.js requires every export of a
// "use server" module to itself be an async Server Action, so the shared
// (non-async, or general-purpose) helpers examination-actions.ts and
// assessment-actions.ts both need - rpcRow, formValue, mapExaminationRpcError
// - live here instead. authorizeMutation is async but is kept alongside
// them since it's part of the same shared surface.
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, type ActionResult } from "@/lib/errors/action-result";

export const MODULE_SLUG = "examinations";

export type ExaminationActionData = { id: string };
export type ExaminationActionState = ActionResult<ExaminationActionData>;

type ExaminationRpcRow = { id: string };

export function rpcRow(data: unknown): ExaminationRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (row && typeof (row as ExaminationRpcRow).id === "string") {
    return row as ExaminationRpcRow;
  }
  return null;
}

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
      "School tenant examinations configuration requires a matching school tenant membership.",
    );
  }

  return permission;
}

export function validationFailure(
  fieldErrors: Record<string, string[]>,
): ExaminationActionState {
  return fail("VALIDATION_FAILED", "Check the highlighted fields.", {
    fieldErrors,
  });
}

// Return type is ActionResult<never> (every branch is a fail()), not the
// concrete ExaminationActionState - never is assignable to any
// ActionResult<T>, so callers with a different success-data shape (e.g.
// assessment-session-actions.ts) can reuse this mapper directly without a
// type mismatch, instead of needing a second near-duplicate mapper.
export function mapExaminationRpcError(
  message: string,
  noun: string,
): ActionResult<never> {
  if (message.includes("DUPLICATE_NAME")) {
    return fail("VALIDATION_FAILED", `This ${noun} name is already used.`, {
      fieldErrors: { name: ["Use a different name."] },
    });
  }
  if (message.includes("NAME_REQUIRED")) {
    return fail("VALIDATION_FAILED", `Enter a name for this ${noun}.`, {
      fieldErrors: { name: [`Enter a name for this ${noun}.`] },
    });
  }
  if (message.includes("TITLE_REQUIRED")) {
    return fail("VALIDATION_FAILED", `Enter a title for this ${noun}.`, {
      fieldErrors: { title: [`Enter a title for this ${noun}.`] },
    });
  }
  if (message.includes("PROMPT_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter the question prompt.", {
      fieldErrors: { prompt: ["Enter the question prompt."] },
    });
  }
  if (message.includes("TOO_MANY_OPTIONS")) {
    return fail("VALIDATION_FAILED", "A question can have at most 6 options.", {
      fieldErrors: { options: ["A question can have at most 6 options."] },
    });
  }
  if (message.includes("INVALID_DIFFICULTY")) {
    return fail("VALIDATION_FAILED", "Choose a valid difficulty.", {
      fieldErrors: { difficulty: ["Choose a valid difficulty."] },
    });
  }
  if (message.includes("INVALID_SUBJECT")) {
    return fail("VALIDATION_FAILED", "Choose a valid subject.", {
      fieldErrors: { subjectId: ["Choose a valid subject."] },
    });
  }
  if (message.includes("INVALID_ACADEMIC_LEVEL")) {
    return fail("VALIDATION_FAILED", "Choose a valid academic level.", {
      fieldErrors: { academicLevelId: ["Choose a valid academic level."] },
    });
  }
  if (message.includes("INVALID_DEPARTMENT")) {
    return fail("VALIDATION_FAILED", "Choose a valid department.", {
      fieldErrors: { departmentId: ["Choose a valid department."] },
    });
  }
  if (message.includes("INVALID_DURATION")) {
    return fail("VALIDATION_FAILED", "Enter a valid duration.", {
      fieldErrors: { durationMinutes: ["Enter a valid duration."] },
    });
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
  if (message.includes("SCHEDULE_REQUIRED")) {
    return fail(
      "VALIDATION_FAILED",
      "A scheduled assessment needs both an opens and closes date.",
      {
        fieldErrors: {
          scheduledOpensAt: [
            "A scheduled assessment needs both an opens and closes date.",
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
  if (message.includes("INVALID_STATUS")) {
    return fail("VALIDATION_FAILED", "Choose a valid status.");
  }
  if (message.includes("SEQUENCE_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Enter a valid position.", {
      fieldErrors: { sequence: ["Enter a valid position."] },
    });
  }
  if (message.includes("SEQUENCE_TAKEN")) {
    return fail(
      "VALIDATION_FAILED",
      "Another question already uses that position.",
      { fieldErrors: { sequence: ["Choose a different position."] } },
    );
  }
  if (message.includes("POINTS_REQUIRED")) {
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
  if (message.includes("INVALID_POINTS")) {
    return fail("VALIDATION_FAILED", "Enter a valid point value.", {
      fieldErrors: { pointsOverride: ["Enter a valid point value."] },
    });
  }
  if (message.includes("QUESTION_DUPLICATE")) {
    return fail(
      "VALIDATION_FAILED",
      "This question is already part of the assessment.",
    );
  }
  if (message.includes("REVIEW_NOTES_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Explain what needs to change.", {
      fieldErrors: { notes: ["Explain what needs to change."] },
    });
  }
  if (message.includes("INVALID_REVIEW_DECISION")) {
    return fail("VALIDATION_FAILED", "Choose a valid decision.");
  }
  if (message.includes("REVIEW_REQUIRED")) {
    return fail(
      "CONFLICT",
      "This assessment needs HOD or School Administrator approval before it can be scheduled.",
    );
  }
  if (message.includes("ALREADY_PENDING_REVIEW")) {
    return fail("CONFLICT", "This assessment is already awaiting review.");
  }
  if (message.includes("ALREADY_APPROVED")) {
    return fail("CONFLICT", "This assessment has already been approved.");
  }
  if (message.includes("NOT_PENDING_REVIEW")) {
    return fail("CONFLICT", "This assessment isn't awaiting review right now.");
  }
  if (message.includes("NOT_DRAFT")) {
    return fail(
      "CONFLICT",
      "Only a draft assessment can be submitted for review.",
    );
  }
  if (message.includes("NOT_EDITABLE")) {
    return fail(
      "CONFLICT",
      "This assessment's questions can no longer be edited.",
    );
  }
  if (message.includes("NOT_CREATOR")) {
    return fail(
      "FORBIDDEN",
      `Only the ${noun} you created can be edited, archived, or deleted - ask someone with review authority for help with someone else's.`,
    );
  }
  if (message.includes("NOT_DELETABLE")) {
    return fail(
      "CONFLICT",
      "Only draft assessments can be deleted. Archive it instead.",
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
  if (message.includes("ACCESS_CODE_GENERATION_FAILED")) {
    return fail(
      "INTERNAL_ERROR",
      "Some access codes could not be generated. Try again.",
    );
  }
  if (message.includes("ACCESS_CODE_STUDENTS_REQUIRED")) {
    return fail("VALIDATION_FAILED", "Select at least one student.");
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
  if (message.includes("SESSION_NOT_ELIGIBLE")) {
    return fail(
      "FORBIDDEN",
      "You are not eligible for this assessment within your scope.",
    );
  }
  if (message.includes("SESSION_ACCESS_CODE_ONLY")) {
    return fail(
      "FORBIDDEN",
      "This assessment can only be started with an access code and PIN issued by your school.",
    );
  }
  if (message.includes("SESSION_ALREADY_SUBMITTED")) {
    return fail("CONFLICT", "This assessment has already been submitted.");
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
  if (message.includes("SCORE_OUT_OF_RANGE")) {
    return fail(
      "VALIDATION_FAILED",
      "Enter a score within the allowed range.",
      {
        fieldErrors: { score: ["Enter a score within the allowed range."] },
      },
    );
  }
  if (message.includes("SESSION_NO_STUDENT_ACCOUNT")) {
    return fail("FORBIDDEN", "No student account is linked to your sign-in.");
  }
  if (message.includes("SESSION_AUTH_REQUIRED")) {
    return fail("UNAUTHENTICATED", "Sign in to start this assessment.");
  }
  if (message.includes("ASSESSMENT_NOT_COMPLETED")) {
    return fail(
      "CONFLICT",
      "This assessment hasn't ended yet, so results can't be published.",
    );
  }
  if (message.includes("NO_SUBMISSIONS_TO_PUBLISH")) {
    return fail(
      "CONFLICT",
      "There are no submissions to publish results for yet.",
    );
  }
  if (message.includes("GRADING_INCOMPLETE")) {
    return fail(
      "CONFLICT",
      "Every submission must be fully graded before results can be published.",
    );
  }
  if (message.includes("RESULT_NOT_AVAILABLE")) {
    return fail("VALIDATION_FAILED", "This result is not available.");
  }
  if (message.includes("RESULT_NO_STUDENT_ACCOUNT")) {
    return fail("FORBIDDEN", "No student account is linked to your sign-in.");
  }
  if (message.includes("RESULT_AUTH_REQUIRED")) {
    return fail("UNAUTHENTICATED", "Sign in to view this result.");
  }
  if (message.includes("RESULT_PROFILE_REQUIRED")) {
    return fail(
      "FORBIDDEN",
      "This page isn't available for your account right now.",
    );
  }
  if (message.includes("RESULT_TENANT_NOT_ACTIVE")) {
    return fail(
      "FORBIDDEN",
      "This page isn't available for your account right now.",
    );
  }
  if (message.includes("HAS_ASSESSMENTS")) {
    return fail(
      "CONFLICT",
      `This ${noun} is used by an assessment and cannot be deleted.`,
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
  if (message.includes("SCOPE_MISMATCH")) {
    return fail(
      "VALIDATION_FAILED",
      "This question's bank isn't within this assessment's academic scope.",
    );
  }
  if (message.includes("INVALID_TYPE")) {
    return fail("VALIDATION_FAILED", "Choose a valid question type.");
  }
  if (message.includes("INVALID_OPTION_MEDIA_PATH")) {
    return fail(
      "VALIDATION_FAILED",
      "One of the option images could not be attached. Upload it again.",
      {
        fieldErrors: {
          options: ["One of the option images could not be attached."],
        },
      },
    );
  }
  if (message.includes("INVALID_OPTIONS")) {
    return fail(
      "VALIDATION_FAILED",
      "Add at least two options for a multiple-choice question.",
      { fieldErrors: { options: ["Add at least two options."] } },
    );
  }
  if (message.includes("INVALID_ANSWER")) {
    return fail(
      "VALIDATION_FAILED",
      "Choose a valid correct answer matching one of the options.",
      { fieldErrors: { correctAnswer: ["Choose a valid correct answer."] } },
    );
  }
  if (message.includes("INVALID_MEDIA_PATH")) {
    return fail("VALIDATION_FAILED", "That media file could not be attached.", {
      fieldErrors: { mediaPath: ["Upload the file again."] },
    });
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
