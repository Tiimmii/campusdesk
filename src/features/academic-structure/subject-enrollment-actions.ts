"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import {
  attachDebugDetail,
  fail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  enrollStudentInSubjectSchema,
  listSubjectEnrolledStudentsSchema,
  listSubjectEnrollmentCandidatesSchema,
  unenrollStudentFromSubjectSchema,
} from "@/features/academic-structure/schemas";

const PERMISSION_MANAGE = "academic_structure.enrollment.manage";

function academicStructurePath(tenantSlug: string) {
  return `/${tenantSlug}/academic-structure?section=subjects`;
}

function formValue(formData: FormData, key: string) {
  return formData.get(key);
}

async function authorizeEnrollmentMutation(tenantId: string) {
  const permission = await requirePermission({
    tenantId,
    permissionCode: PERMISSION_MANAGE,
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School tenant subject enrollment requires a matching school tenant membership.",
    );
  }

  return permission;
}

// Mirrors mapAttendanceRpcError's own per-feature-helper convention - this
// story's RPCs raise their own ACADEMIC_STRUCTURE_ENROLLMENT_* prefix,
// distinct from academic-structure's existing ACADEMIC_STRUCTURE_* codes
// (create/update/archive), so it gets its own mapping rather than growing
// actions.ts's mapAcademicStructureRpcError with an unrelated prefix.
function mapSubjectEnrollmentRpcError(message: string): ActionResult<never> {
  if (message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_SUBJECT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid subject.", {
      fieldErrors: { subjectId: ["Choose a valid subject."] },
    });
  }
  if (message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_STUDENT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This student could not be found.");
  }
  if (message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_FOUND")) {
    return fail("NOT_FOUND", "This workspace could not be found.");
  }
  if (message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_SUSPENDED")) {
    return fail("TENANT_SUSPENDED", "This school workspace is suspended.");
  }
  if (message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_ACTIVE")) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This workspace is unavailable for edits right now.",
    );
  }
  if (
    message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN") ||
    message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "You do not have permission to manage enrollment for this subject within your assigned scope.",
    );
  }
  if (
    message.includes("ACADEMIC_STRUCTURE_ENROLLMENT_AUDIT_MODULE_NOT_FOUND")
  ) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "The record was not saved because the audit module could not be resolved.",
    );
  }
  return fail("INTERNAL_ERROR", "This could not be saved.");
}

export type EnrollStudentInSubjectActionData = {
  studentId: string;
  subjectId: string;
  status: string;
};
export type EnrollStudentInSubjectActionState =
  ActionResult<EnrollStudentInSubjectActionData>;

type EnrollmentRpcRow = {
  student_id: string;
  subject_id: string;
  status: string;
};

function enrollmentRpcRow(data: unknown): EnrollmentRpcRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (
    row &&
    typeof (row as EnrollmentRpcRow).student_id === "string" &&
    typeof (row as EnrollmentRpcRow).subject_id === "string" &&
    typeof (row as EnrollmentRpcRow).status === "string"
  ) {
    return row as EnrollmentRpcRow;
  }
  return null;
}

// Task 3, Subtask 3.1 - FormData-based (useActionState), mirroring
// enrollStudentFingerprint's own shape.
export async function enrollStudentInSubject(
  _previousState: EnrollStudentInSubjectActionState,
  formData: FormData,
): Promise<EnrollStudentInSubjectActionState> {
  const parsed = enrollStudentInSubjectSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    studentId: formValue(formData, "studentId"),
    subjectId: formValue(formData, "subjectId"),
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid student and subject.");
  }

  const permission = await authorizeEnrollmentMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("enroll_student_in_subject", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
    p_subject_id: parsed.data.subjectId,
  });

  if (error) {
    return attachDebugDetail(
      mapSubjectEnrollmentRpcError(error.message),
      error.message,
    );
  }

  const row = enrollmentRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(academicStructurePath(parsed.data.tenantSlug));

  return ok(
    {
      studentId: row.student_id,
      subjectId: row.subject_id,
      status: row.status,
    },
    "Student enrolled.",
  );
}

export type UnenrollStudentFromSubjectActionData =
  EnrollStudentInSubjectActionData;
export type UnenrollStudentFromSubjectActionState =
  ActionResult<UnenrollStudentFromSubjectActionData>;

export async function unenrollStudentFromSubject(
  _previousState: UnenrollStudentFromSubjectActionState,
  formData: FormData,
): Promise<UnenrollStudentFromSubjectActionState> {
  const parsed = unenrollStudentFromSubjectSchema.safeParse({
    tenantId: formValue(formData, "tenantId"),
    tenantSlug: formValue(formData, "tenantSlug"),
    studentId: formValue(formData, "studentId"),
    subjectId: formValue(formData, "subjectId"),
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid student and subject.");
  }

  const permission = await authorizeEnrollmentMutation(parsed.data.tenantId);
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("unenroll_student_from_subject", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_student_id: parsed.data.studentId,
    p_subject_id: parsed.data.subjectId,
  });

  if (error) {
    return attachDebugDetail(
      mapSubjectEnrollmentRpcError(error.message),
      error.message,
    );
  }

  const row = enrollmentRpcRow(data);
  if (!row) return fail("INTERNAL_ERROR", "This could not be saved.");

  revalidatePath(academicStructurePath(parsed.data.tenantSlug));

  return ok(
    {
      studentId: row.student_id,
      subjectId: row.subject_id,
      status: row.status,
    },
    "Student unenrolled.",
  );
}

export type SubjectEnrollmentCandidate = {
  studentId: string;
  firstName: string;
  lastName: string;
  admissionNumber: string | null;
  alreadyEnrolled: boolean;
};

type CandidateRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  admission_number: string | null;
  already_enrolled: boolean;
};

// Task 3 support - not a Server Action wrapping a form, called directly
// from a debounced search input (mirrors listFingerprintEnrollmentCandidates).
export async function listSubjectEnrollmentCandidates(
  tenantId: string,
  tenantSlug: string,
  subjectId: string,
  search: string,
): Promise<ActionResult<SubjectEnrollmentCandidate[]>> {
  const parsed = listSubjectEnrollmentCandidatesSchema.safeParse({
    tenantId,
    tenantSlug,
    subjectId,
    search,
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid subject.");
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_subject_enrollment_candidates",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_subject_id: parsed.data.subjectId,
      p_search: parsed.data.search,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapSubjectEnrollmentRpcError(error.message),
      error.message,
    );
  }

  return ok(
    ((data ?? []) as CandidateRow[]).map((row) => ({
      studentId: row.student_id,
      firstName: row.first_name,
      lastName: row.last_name,
      admissionNumber: row.admission_number,
      alreadyEnrolled: row.already_enrolled,
    })),
  );
}

export type SubjectEnrolledStudent = {
  studentId: string;
  firstName: string;
  lastName: string;
  admissionNumber: string | null;
};

type EnrolledStudentRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  admission_number: string | null;
};

export async function listSubjectEnrolledStudents(
  tenantId: string,
  tenantSlug: string,
  subjectId: string,
): Promise<ActionResult<SubjectEnrolledStudent[]>> {
  const parsed = listSubjectEnrolledStudentsSchema.safeParse({
    tenantId,
    tenantSlug,
    subjectId,
  });
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid subject.");
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("list_subject_enrolled_students", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_subject_id: parsed.data.subjectId,
  });

  if (error) {
    return attachDebugDetail(
      mapSubjectEnrollmentRpcError(error.message),
      error.message,
    );
  }

  return ok(
    ((data ?? []) as EnrolledStudentRow[]).map((row) => ({
      studentId: row.student_id,
      firstName: row.first_name,
      lastName: row.last_name,
      admissionNumber: row.admission_number,
    })),
  );
}

export type SubjectHasEnrollmentActionState = ActionResult<{
  hasEnrollment: boolean;
}>;

// Task 3, Subtask 3.3 - small client-callable lookup backing
// AttendanceSlotPicker's conditional level/department fields (Scope
// Decision 7). Lives here (not in the attendance feature) since it reads
// an academic-structure concept - the attendance feature only consumes it.
export async function getSubjectHasEnrollment(
  tenantId: string,
  subjectId: string,
): Promise<SubjectHasEnrollmentActionState> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("subject_has_enrollment", {
    p_tenant_id: tenantId,
    p_subject_id: subjectId,
  });

  if (error) {
    return fail("INTERNAL_ERROR", "Could not check this subject right now.");
  }

  return ok({ hasEnrollment: data === true });
}
