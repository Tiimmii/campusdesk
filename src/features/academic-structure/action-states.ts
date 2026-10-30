import { ok, type ActionResult } from "@/lib/errors/action-result";
import type {
  EnrollStudentInSubjectActionState,
  UnenrollStudentFromSubjectActionState,
} from "@/features/academic-structure/subject-enrollment-actions";

export type AcademicStructureActionState = ActionResult<{ id: string }>;

export const initialAcademicStructureActionState: AcademicStructureActionState =
  ok({ id: "" });

export const initialEnrollStudentInSubjectState: EnrollStudentInSubjectActionState =
  ok({ studentId: "", subjectId: "", status: "" });

export const initialUnenrollStudentFromSubjectState: UnenrollStudentFromSubjectActionState =
  ok({ studentId: "", subjectId: "", status: "" });
